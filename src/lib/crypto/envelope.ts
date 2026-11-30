import { fromBase64Url, fromUtf8, randomBytes, toBase64Url, utf8, type Bytes } from '@/lib/crypto/encoding'

/**
 * One encrypted value, as it is stored: `1.<iv>.<ciphertext and tag>`.
 *
 * AES-GCM with a fresh 96-bit IV every time. The additional data names where
 * the value belongs (`merit/1/<scope>`, e.g. the table and the row's key), so
 * a ciphertext copied into another row, or another account, does not open.
 *
 * JSON is padded with spaces to a multiple of 32 bytes before it is encrypted:
 * otherwise the length of a ciphertext would tell a short note from a long one,
 * or a two-digit weight from a three-digit one.
 */

export const ENVELOPE_VERSION = '1'
export const ENVELOPE_PATTERN = /^1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$/
const IV_BYTES = 12
const PAD_TO = 32

/** Anything wrong with an envelope: malformed, tampered, or the wrong key. */
export class EnvelopeError extends Error {
  constructor(reason: string) {
    super(`envelope: ${reason}`)
    this.name = 'EnvelopeError'
  }
}

export const additionalData = (scope: string): Bytes => utf8(`merit/${ENVELOPE_VERSION}/${scope}`)

export async function seal(key: CryptoKey, scope: string, plaintext: Uint8Array): Promise<string> {
  const iv = randomBytes(IV_BYTES)
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: additionalData(scope) },
    key,
    new Uint8Array(plaintext),
  )
  return `${ENVELOPE_VERSION}.${toBase64Url(iv)}.${toBase64Url(new Uint8Array(sealed))}`
}

export async function open(key: CryptoKey, scope: string, envelope: string): Promise<Bytes> {
  if (!ENVELOPE_PATTERN.test(envelope)) throw new EnvelopeError('malformed')
  const [, iv, sealed] = envelope.split('.')
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64Url(iv), additionalData: additionalData(scope) },
      key,
      fromBase64Url(sealed),
    )
    return new Uint8Array(plain)
  } catch {
    throw new EnvelopeError('does not open with this key here')
  }
}

export function pad(json: string): string {
  const length = utf8(json).length
  return json + ' '.repeat((PAD_TO - (length % PAD_TO)) % PAD_TO)
}

export async function sealJson(key: CryptoKey, scope: string, value: unknown): Promise<string> {
  return seal(key, scope, utf8(pad(JSON.stringify(value))))
}

export async function openJson<T>(key: CryptoKey, scope: string, envelope: string): Promise<T> {
  const bytes = await open(key, scope, envelope)
  try {
    return JSON.parse(fromUtf8(bytes)) as T
  } catch {
    throw new EnvelopeError('not JSON')
  }
}
