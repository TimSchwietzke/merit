import { fromBase64Url, randomBytes, toBase64Url } from '@/lib/crypto/encoding'
import { importEscrowPublicKey, sealForEscrow } from '@/lib/crypto/escrow'
import { ESCROW_KEY_IS_PLACEHOLDER, ESCROW_PUBLIC_KEY } from '@/lib/crypto/escrow-public-key'
import { DEFAULT_KDF, passwordKeys, type KdfParams, type PasswordKeys } from '@/lib/crypto/kdf'
import { generateDataKey, unwrapDataKey, wrapDataKey } from '@/lib/crypto/keys'
import { db } from '@/lib/offline/db'
import { supabase } from '@/lib/supabase'

/**
 * The key vault: signing in, setting encryption up, unlocking a device, and
 * changing the password (docs/specs/encryption.md).
 *
 * The password never leaves the device. It is stretched (Argon2id) into a key
 * that unwraps the account's data key, and into a separate secret that Supabase
 * Auth gets instead of the password. An account set up before this existed
 * still signs in with its plain password once, and then chooses a new one,
 * which is when its keys are made.
 *
 * Every write that could leave an account without a working key is ordered so
 * that an interruption at any point leaves one that works: new wraps go into
 * the `next_*` slot first, Auth is changed second, the slot is promoted last,
 * and sign-in tries both slots. The database refuses anything else
 * (`user_keys_guard`).
 */

export interface UserKeys {
  user_id: string
  kdf_params: KdfParams
  kdf_salt: string
  dek_by_password: string
  dek_by_escrow: string
  next_kdf_params: KdfParams | null
  next_kdf_salt: string | null
  next_dek_by_password: string | null
  auth_upgraded_at: string | null
}

/** Everything a vault call can fail with, each with a sentence of its own. */
export type VaultError =
  | 'wrongPassword'
  | 'wrongCurrent'
  | 'samePassword'
  | 'offline'
  | 'notReady'
  | 'failed'

export class VaultFailure extends Error {
  readonly reason: VaultError
  constructor(reason: VaultError) {
    super(`vault: ${reason}`)
    this.name = 'VaultFailure'
    this.reason = reason
  }
}

/** Stored parameters, checked rather than trusted. Null if they are not ones merit writes. */
export function parseKdfParams(value: unknown): KdfParams | null {
  if (!value || typeof value !== 'object') return null
  const params = value as Record<string, unknown>
  const whole = (n: unknown, min: number) => typeof n === 'number' && Number.isInteger(n) && n >= min
  if (params.kdf === 'argon2id') {
    if (!whole(params.memoryKiB, 8) || !whole(params.iterations, 1) || !whole(params.parallelism, 1)) return null
    return {
      kdf: 'argon2id',
      memoryKiB: params.memoryKiB as number,
      iterations: params.iterations as number,
      parallelism: params.parallelism as number,
    }
  }
  if (params.kdf === 'pbkdf2-sha256') {
    return whole(params.iterations, 1) ? { kdf: 'pbkdf2-sha256', iterations: params.iterations as number } : null
  }
  return null
}

/** The slots a stored row offers for unwrapping, current first. */
export function slotsOf(row: UserKeys): { slot: 'current' | 'next'; params: KdfParams; salt: string; wrapped: string }[] {
  const slots: { slot: 'current' | 'next'; params: KdfParams; salt: string; wrapped: string }[] = []
  const current = parseKdfParams(row.kdf_params)
  if (current) slots.push({ slot: 'current', params: current, salt: row.kdf_salt, wrapped: row.dek_by_password })
  const next = parseKdfParams(row.next_kdf_params)
  if (next && row.next_kdf_salt && row.next_dek_by_password) {
    slots.push({ slot: 'next', params: next, salt: row.next_kdf_salt, wrapped: row.next_dek_by_password })
  }
  return slots
}

const derive = (password: string, salt: string, params: KdfParams): Promise<PasswordKeys> =>
  passwordKeys(password, fromBase64Url(salt), params)

const isNetwork = (error: unknown) => {
  const { name, code } = (error ?? {}) as { name?: string; code?: string }
  return name === 'AuthRetryableFetchError' || name === 'TypeError' || code === 'network_error'
}

// ── State that lives only in memory ───────────────────────────────────────

/**
 * The plain password typed at a legacy sign-in, kept for the one screen that
 * follows it: setup checks the new password differs from it, and does not have
 * to ask for it again. Memory only, cleared by setup and by signing out.
 */
let typedAtSignIn: string | null = null
export const passwordTypedAtSignIn = () => typedAtSignIn
export const forgetTypedPassword = () => {
  typedAtSignIn = null
}

/**
 * A sign-in in progress. Supabase announces the new session before this module
 * has stored the device key, so the vault waits for it rather than flashing
 * the unlock screen for a moment.
 */
let pending: Promise<unknown> | null = null
export const signInInProgress = () => pending

// ── The device's copy ─────────────────────────────────────────────────────

export async function deviceKey(userId: string): Promise<CryptoKey | null> {
  return (await db.keys.get(userId))?.dataKey ?? null
}

async function keep(userId: string, dataKey: CryptoKey, row: UserKeys): Promise<void> {
  await db.keys.put({ userId, dataKey, row })
}

export async function fetchKeys(userId: string): Promise<UserKeys | null> {
  const { data, error } = await supabase.from('user_keys').select('*').eq('user_id', userId).maybeSingle()
  if (error) throw new VaultFailure(isNetwork(error) ? 'offline' : 'failed')
  return (data as unknown as UserKeys | null) ?? null
}

/** Move the `next_*` slot into place. Only ever after it has been proven to open. */
async function promote(row: UserKeys): Promise<UserKeys> {
  const { data, error } = await supabase
    .from('user_keys')
    .update({
      kdf_params: row.next_kdf_params as KdfParams,
      kdf_salt: row.next_kdf_salt as string,
      dek_by_password: row.next_dek_by_password as string,
      next_kdf_params: null,
      next_kdf_salt: null,
      next_dek_by_password: null,
    })
    .eq('user_id', row.user_id)
    .select('*')
    .single()
  // Not promoted is not broken: sign-in and unlock try both slots.
  return error || !data ? row : (data as unknown as UserKeys)
}

/** Open the data key with a password, from whichever slot it opens. */
async function open(row: UserKeys, password: string, options: { extractable?: boolean } = {}) {
  for (const slot of slotsOf(row)) {
    const keys = await derive(password, slot.salt, slot.params)
    try {
      const dataKey = await unwrapDataKey(slot.wrapped, keys.kek, 'password', row.user_id, options)
      return { dataKey, keys, slot: slot.slot }
    } catch {
      // Not this slot.
    }
  }
  return null
}

// ── Signing in ────────────────────────────────────────────────────────────

/** The salt and parameters for an address, before there is a session. */
async function authParams(email: string): Promise<{ legacy: boolean; slots: { kdf_params: unknown; kdf_salt: string }[] }> {
  const { data, error } = await supabase.rpc('auth_params', { email })
  if (error || !data) throw new VaultFailure(isNetwork(error) ? 'offline' : 'failed')
  return data as { legacy: boolean; slots: { kdf_params: unknown; kdf_salt: string }[] }
}

/**
 * Sign in, and unlock this device on the way.
 *
 * Returns the Supabase error to show, or null. An account not set up yet signs
 * in with its plain password and lands on the setup screen; a set-up account
 * only ever sends the derived secret.
 */
export function signIn(email: string, password: string): Promise<{ error: unknown }> {
  const run = (async (): Promise<{ error: unknown }> => {
    const address = email.trim()
    let params: Awaited<ReturnType<typeof authParams>>
    try {
      params = await authParams(address)
    } catch (failure) {
      return { error: failure instanceof VaultFailure && failure.reason === 'offline' ? { name: 'TypeError' } : failure }
    }

    // Not set up yet: the plain password, this once. Tried first, because it is
    // what every such account still has.
    if (params.legacy) {
      const plain = await supabase.auth.signInWithPassword({ email: address, password })
      if (!plain.error) {
        typedAtSignIn = password
        return { error: null }
      }
      if (isNetwork(plain.error)) return { error: plain.error }
    }

    let lastError: unknown = { code: 'invalid_credentials' }
    for (const slot of params.slots) {
      const kdf = parseKdfParams(slot.kdf_params)
      if (!kdf) continue
      const keys = await derive(password, slot.kdf_salt, kdf)
      const result = await supabase.auth.signInWithPassword({ email: address, password: keys.authSecret })
      if (result.error) {
        if (isNetwork(result.error)) return { error: result.error }
        lastError = result.error
        continue
      }
      await afterSignIn(result.data.user.id, password).catch(() => {
        // Signed in but not unlocked: the vault asks for the password again,
        // which is the honest state to be in.
      })
      return { error: null }
    }
    return { error: lastError }
  })()

  pending = run.finally(() => {
    pending = null
  })
  return run
}

async function afterSignIn(userId: string, password: string): Promise<void> {
  let row = await fetchKeys(userId)
  if (!row) return
  const opened = await open(row, password)
  if (!opened) return
  if (opened.slot === 'next') row = await promote(row)
  // Auth already holds the derived secret (or this sign-in would have failed),
  // so an interrupted setup is finished here.
  if (!row.auth_upgraded_at) {
    const { data } = await supabase
      .from('user_keys')
      .update({ auth_upgraded_at: new Date().toISOString() })
      .eq('user_id', userId)
      .select('*')
      .single()
    if (data) row = data as unknown as UserKeys
  }
  await keep(userId, opened.dataKey, row)
}

// ── Setting up ────────────────────────────────────────────────────────────

/**
 * Choose the account's own password, and make its keys with it (AC5).
 *
 * `current` is the password the account signs in with today: the one typed at
 * sign-in if that just happened, otherwise asked for on the setup screen, which
 * also proves it is the account's owner holding the phone.
 */
/**
 * Whether this build may set accounts up. A production build with the
 * placeholder recovery key would create recovery copies nobody can open.
 */
export const canSetUp = () => !(ESCROW_KEY_IS_PLACEHOLDER && import.meta.env.PROD)

export async function setUp(userId: string, email: string, next: string, current: string): Promise<void> {
  if (!canSetUp()) throw new VaultFailure('notReady')
  if (next === current) throw new VaultFailure('samePassword')

  // A fresh sign-in with the current password: proves it, and gives Supabase a
  // recent sign-in, which a password change may require.
  if (current !== typedAtSignIn) {
    const check = await supabase.auth.signInWithPassword({ email, password: current })
    if (check.error) throw new VaultFailure(isNetwork(check.error) ? 'offline' : 'wrongCurrent')
  }

  const salt = randomBytes(16)
  const keys = await passwordKeys(next, salt, DEFAULT_KDF)
  const dataKey = await generateDataKey()
  const escrowKey = await importEscrowPublicKey(ESCROW_PUBLIC_KEY)

  const draft = {
    user_id: userId,
    kdf_params: DEFAULT_KDF,
    kdf_salt: toBase64Url(salt),
    dek_by_password: await wrapDataKey(dataKey, keys.kek, 'password', userId),
    dek_by_escrow: await sealForEscrow(dataKey, escrowKey, userId),
    next_kdf_params: null,
    next_kdf_salt: null,
    next_dek_by_password: null,
  }

  // Upsert: an earlier attempt that stopped before Auth was changed left a row
  // nothing depends on yet. The guard refuses this if the account is set up.
  const { error: writeError } = await supabase.from('user_keys').upsert(draft, { onConflict: 'user_id' })
  if (writeError) throw new VaultFailure(isNetwork(writeError) ? 'offline' : 'failed')

  // What the server holds now, unwrapped with the new password, before Auth is
  // touched. If this fails nothing has changed for the account.
  const stored = await fetchKeys(userId)
  if (!stored) throw new VaultFailure('failed')
  const kept = await unwrapDataKey(stored.dek_by_password, keys.kek, 'password', userId).catch(() => null)
  if (!kept) throw new VaultFailure('failed')

  const { error: authError } = await supabase.auth.updateUser({ password: keys.authSecret })
  if (authError) throw new VaultFailure(isNetwork(authError) ? 'offline' : 'failed')

  const { data: upgraded } = await supabase
    .from('user_keys')
    .update({ auth_upgraded_at: new Date().toISOString() })
    .eq('user_id', userId)
    .select('*')
    .single()

  await keep(userId, kept, (upgraded as unknown as UserKeys | null) ?? stored)
  typedAtSignIn = null
}

// ── Unlocking a device ────────────────────────────────────────────────────

/** A device that is signed in but has no key yet (AC12): the password opens it. */
export async function unlock(userId: string, password: string): Promise<void> {
  let row = await fetchKeys(userId)
  if (!row) throw new VaultFailure('failed')
  const opened = await open(row, password)
  if (!opened) throw new VaultFailure('wrongPassword')
  if (opened.slot === 'next') row = await promote(row)
  await keep(userId, opened.dataKey, row)
}

// ── Changing the password ─────────────────────────────────────────────────

/** AC17: the old password is checked on the device; the data key stays the same. */
export async function changePassword(userId: string, email: string, current: string, next: string): Promise<void> {
  if (next === current) throw new VaultFailure('samePassword')
  let row = await fetchKeys(userId)
  if (!row) throw new VaultFailure('failed')

  const opened = await open(row, current, { extractable: true })
  if (!opened) throw new VaultFailure('wrongCurrent')

  // A recent sign-in for Supabase, with what Auth holds now.
  const check = await supabase.auth.signInWithPassword({ email, password: opened.keys.authSecret })
  if (check.error) throw new VaultFailure(isNetwork(check.error) ? 'offline' : 'failed')
  if (opened.slot === 'next') row = await promote(row)

  const salt = randomBytes(16)
  const keys = await passwordKeys(next, salt, DEFAULT_KDF)
  const { data: staged, error: stageError } = await supabase
    .from('user_keys')
    .update({
      next_kdf_params: DEFAULT_KDF,
      next_kdf_salt: toBase64Url(salt),
      next_dek_by_password: await wrapDataKey(opened.dataKey, keys.kek, 'password', userId),
    })
    .eq('user_id', userId)
    .select('*')
    .single()
  if (stageError || !staged) throw new VaultFailure(isNetwork(stageError) ? 'offline' : 'failed')

  const { error: authError } = await supabase.auth.updateUser({ password: keys.authSecret })
  if (authError) throw new VaultFailure(isNetwork(authError) ? 'offline' : 'failed')

  row = await promote(staged as unknown as UserKeys)
  const kept = await unwrapDataKey(row.dek_by_password, keys.kek, 'password', userId).catch(() => null)
  if (kept) await keep(userId, kept, row)
}
