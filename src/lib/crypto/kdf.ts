import { argon2id } from 'hash-wasm'

import { toBase64Url, utf8, type Bytes } from '@/lib/crypto/encoding'

/**
 * From a password to the two things it unlocks (docs/specs/encryption.md).
 *
 *   master key   Argon2id(password, salt), 32 bytes. Slow on purpose: it is
 *                the only thing between a stolen database and a password
 *                guessed offline.
 *   key wrap     HKDF(master, "merit/1/kek"): opens the account's data key.
 *   auth secret  HKDF(master, "merit/1/auth"): what Supabase Auth is given
 *                as the password. Supabase never sees the password itself,
 *                and cannot get from the auth secret back to the key wrap.
 *
 * The parameters are stored with each account, so they can be raised later
 * without locking anybody out; `isStrongEnough` is what a new write must meet.
 */

export type KdfParams =
  | { kdf: 'argon2id'; memoryKiB: number; iterations: number; parallelism: number }
  | { kdf: 'pbkdf2-sha256'; iterations: number }

/** About a second on a recent phone; 64 MiB is what makes a GPU slow too. */
export const DEFAULT_KDF: KdfParams = { kdf: 'argon2id', memoryKiB: 65536, iterations: 3, parallelism: 1 }

/** OWASP's floors (Password Storage Cheat Sheet). Below them nothing is written. */
export function isStrongEnough(params: KdfParams): boolean {
  if (params.kdf === 'pbkdf2-sha256') return params.iterations >= 600_000
  return params.memoryKiB >= 19456 && params.iterations >= 2 && params.parallelism >= 1
}

export const MASTER_KEY_BYTES = 32
export const SALT_BYTES = 16

/**
 * The same password typed on two keyboards must give the same key: "ä" can
 * arrive as one code point or as "a" plus a combining mark, and only NFC
 * makes them equal.
 */
const normalise = (password: string) => utf8(password.normalize('NFC'))

export async function deriveMasterKey(password: string, salt: Uint8Array, params: KdfParams): Promise<Bytes> {
  const secret = normalise(password)
  try {
    if (params.kdf === 'argon2id') {
      const hash = await argon2id({
        password: secret,
        salt,
        iterations: params.iterations,
        parallelism: params.parallelism,
        memorySize: params.memoryKiB,
        hashLength: MASTER_KEY_BYTES,
        outputType: 'binary',
      })
      return new Uint8Array(hash)
    }
    const material = await crypto.subtle.importKey('raw', secret, 'PBKDF2', false, ['deriveBits'])
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: new Uint8Array(salt), iterations: params.iterations },
      material,
      MASTER_KEY_BYTES * 8,
    )
    return new Uint8Array(bits)
  } finally {
    secret.fill(0)
  }
}

/** RFC 5869 HKDF with SHA-256. */
export async function hkdf(ikm: Uint8Array, salt: Uint8Array, info: string | Uint8Array, length: number): Promise<Bytes> {
  const material = await crypto.subtle.importKey('raw', new Uint8Array(ikm), 'HKDF', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(salt),
      info: typeof info === 'string' ? utf8(info) : new Uint8Array(info),
    },
    material,
    length * 8,
  )
  return new Uint8Array(bits)
}

/**
 * The Supabase password is the auth secret with a fixed prefix, so it meets any
 * "lower, upper, digit, symbol" rule the project might switch on. 4 + 43
 * characters, under bcrypt's 72-byte limit.
 */
export const AUTH_SECRET_PREFIX = 'Mm1!'

export interface PasswordKeys {
  /** Wraps and unwraps the account's data key. Never leaves the device. */
  kek: CryptoKey
  /** Sent to Supabase Auth in place of the password. */
  authSecret: string
}

export async function splitMasterKey(master: Uint8Array): Promise<PasswordKeys> {
  const noSalt = new Uint8Array(0)
  const kekBytes = await hkdf(master, noSalt, 'merit/1/kek', 32)
  const authBytes = await hkdf(master, noSalt, 'merit/1/auth', 32)
  try {
    const kek = await crypto.subtle.importKey('raw', kekBytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
    return { kek, authSecret: AUTH_SECRET_PREFIX + toBase64Url(authBytes) }
  } finally {
    kekBytes.fill(0)
    authBytes.fill(0)
  }
}

/** Password in, both keys out. The master key does not outlive the call. */
export async function passwordKeys(password: string, salt: Uint8Array, params: KdfParams): Promise<PasswordKeys> {
  const master = await deriveMasterKey(password, salt, params)
  try {
    return await splitMasterKey(master)
  } finally {
    master.fill(0)
  }
}
