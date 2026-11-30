import { fromBase64Url, toBase64Url, utf8 } from '@/lib/crypto/encoding'
import { EnvelopeError } from '@/lib/crypto/envelope'

/**
 * The operator's recovery key: why a forgotten password never loses data.
 *
 * Every account's data key is also encrypted to the operator's public key
 * (RSA-OAEP, 3072 bits, SHA-256). The private half exists only offline with
 * the owner and is used by `scripts/recover-account` for one account at a time,
 * when that person asks. The database alone opens nothing.
 *
 * The OAEP label carries the account's id, so a recovery blob copied onto
 * another account does not open there either.
 */

export const ESCROW_VERSION = 'e1'
const ALGORITHM = { name: 'RSA-OAEP', hash: 'SHA-256' } as const
const label = (userId: string) => utf8(`merit/1/escrow/${userId}`)

export function importEscrowPublicKey(jwk: JsonWebKey): Promise<CryptoKey> {
  return crypto.subtle.importKey('jwk', jwk, ALGORITHM, false, ['encrypt'])
}

export function importEscrowPrivateKey(jwk: JsonWebKey): Promise<CryptoKey> {
  return crypto.subtle.importKey('jwk', jwk, ALGORITHM, false, ['decrypt'])
}

/** Once, on the owner's machine. The private key never goes near the app. */
export function generateEscrowKeyPair(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(
    { ...ALGORITHM, modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]) },
    true,
    ['encrypt', 'decrypt'],
  )
}

export async function sealForEscrow(dataKey: CryptoKey, publicKey: CryptoKey, userId: string): Promise<string> {
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', dataKey))
  try {
    const sealed = await crypto.subtle.encrypt({ name: 'RSA-OAEP', label: label(userId) }, publicKey, raw)
    return `${ESCROW_VERSION}.${toBase64Url(new Uint8Array(sealed))}`
  } finally {
    raw.fill(0)
  }
}

/** For the recovery script: extractable, because it is wrapped again at once. */
export async function openFromEscrow(blob: string, privateKey: CryptoKey, userId: string): Promise<CryptoKey> {
  const [version, body] = blob.split('.')
  if (version !== ESCROW_VERSION || !body) throw new EnvelopeError('malformed recovery blob')
  let raw: Uint8Array<ArrayBuffer>
  try {
    raw = new Uint8Array(await crypto.subtle.decrypt({ name: 'RSA-OAEP', label: label(userId) }, privateKey, fromBase64Url(body)))
  } catch {
    throw new EnvelopeError('recovery blob does not open for this account')
  }
  try {
    return await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt'])
  } finally {
    raw.fill(0)
  }
}
