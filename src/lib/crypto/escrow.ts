import { fromBase64Url, toBase64Url, type Bytes } from '@/lib/crypto/encoding'
import { EnvelopeError, open, seal } from '@/lib/crypto/envelope'
import { hkdf } from '@/lib/crypto/kdf'

/**
 * The operator's recovery key: why a forgotten password never loses data.
 *
 * Every account's data key is also encrypted to the operator's public key, an
 * ECDH P-256 key. Each copy uses a fresh throwaway key pair: ECDH between the
 * throwaway private key and the operator's public key gives a shared secret,
 * HKDF turns it into an AES-GCM key bound to the account, and that seals the
 * data key. Only the operator's private key can recompute the secret.
 *
 * Elliptic curve rather than RSA so the private key fits on paper: its secret
 * part is 32 bytes, 43 characters. The private half exists only offline with
 * the owner (password manager and paper) and is used by the recovery script for
 * one account at a time, when that person asks. The database alone opens
 * nothing.
 *
 *   e2.<throwaway public key, 65 bytes raw>.<envelope>
 */

export const ESCROW_VERSION = 'e2'
const CURVE = { name: 'ECDH', namedCurve: 'P-256' } as const
const scope = (userId: string) => `escrow/${userId}`

export function importEscrowPublicKey(jwk: JsonWebKey): Promise<CryptoKey> {
  return crypto.subtle.importKey('jwk', jwk, CURVE, false, [])
}

/**
 * The private key from its paper form: the secret `d` plus the public `x` and
 * `y`, which are in the repo anyway (`escrow-public-key.ts`).
 */
export function importEscrowPrivateKey(jwk: JsonWebKey): Promise<CryptoKey> {
  return crypto.subtle.importKey('jwk', { ...jwk, key_ops: undefined, ext: undefined }, CURVE, false, ['deriveBits'])
}

/** Once, on the owner's machine (`scripts/escrow-keygen.mjs`). */
export function generateEscrowKeyPair(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(CURVE, true, ['deriveBits'])
}

async function wrappingKey(secret: ArrayBuffer, ephemeralPublic: Bytes, userId: string): Promise<CryptoKey> {
  const bytes = await hkdf(new Uint8Array(secret), ephemeralPublic, `merit/1/escrow/${userId}`, 32)
  try {
    return await crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
  } finally {
    bytes.fill(0)
  }
}

export async function sealForEscrow(dataKey: CryptoKey, publicKey: CryptoKey, userId: string): Promise<string> {
  const ephemeral = await crypto.subtle.generateKey(CURVE, true, ['deriveBits'])
  const ephemeralPublic = new Uint8Array(await crypto.subtle.exportKey('raw', ephemeral.publicKey))
  const secret = await crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, ephemeral.privateKey, 256)
  const key = await wrappingKey(secret, ephemeralPublic, userId)
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', dataKey))
  try {
    return `${ESCROW_VERSION}.${toBase64Url(ephemeralPublic)}.${await seal(key, scope(userId), raw)}`
  } finally {
    raw.fill(0)
  }
}

/** For the recovery script: extractable, because it is wrapped again at once. */
export async function openFromEscrow(blob: string, privateKey: CryptoKey, userId: string): Promise<CryptoKey> {
  const [version, ephemeral, ...envelope] = blob.split('.')
  if (version !== ESCROW_VERSION || !ephemeral || envelope.length !== 3) {
    throw new EnvelopeError('malformed recovery blob')
  }
  let ephemeralPublic: Bytes
  let publicKey: CryptoKey
  try {
    ephemeralPublic = fromBase64Url(ephemeral)
    publicKey = await crypto.subtle.importKey('raw', ephemeralPublic, CURVE, false, [])
  } catch {
    throw new EnvelopeError('malformed recovery blob')
  }
  const secret = await crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256)
  const key = await wrappingKey(secret, ephemeralPublic, userId)
  let raw: Bytes
  try {
    raw = await open(key, scope(userId), envelope.join('.'))
  } catch {
    throw new EnvelopeError('recovery blob does not open for this account')
  }
  try {
    return await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt'])
  } finally {
    raw.fill(0)
  }
}
