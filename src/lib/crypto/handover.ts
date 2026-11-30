import { hkdf } from '@/lib/crypto/kdf'
import { randomBytes, utf8 } from '@/lib/crypto/encoding'

/**
 * The one-time code that carries a recovered account back to its owner.
 *
 * The recovery script opens the data key with the operator's key and wraps it
 * under this code; the person types the code into the app, which unwraps the
 * key and wraps it again under their new password. 120 random bits, so no slow
 * key derivation is needed: there is nothing to guess.
 *
 * Crockford base32 in six groups of four, read out over a phone or typed from
 * a message: no I, L, O or U, and the look-alikes are forgiven on the way in.
 */

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const CODE_LENGTH = 24 // 24 × 5 bits = 120 bits = 15 bytes

export function generateHandoverCode(): string {
  const bytes = randomBytes(15)
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  bytes.fill(0)
  return out.match(/.{4}/g)!.join('-')
}

/** The code as typed, made canonical, or null if it cannot be one. */
export function normaliseHandoverCode(input: string): string | null {
  const plain = input
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
  if (plain.length !== CODE_LENGTH) return null
  if ([...plain].some((char) => !ALPHABET.includes(char))) return null
  return plain.match(/.{4}/g)!.join('-')
}

/** The wrapping key for one handover. The salt is stored next to the wrapped key. */
export async function handoverKey(code: string, salt: Uint8Array): Promise<CryptoKey> {
  const canonical = normaliseHandoverCode(code)
  if (!canonical) throw new TypeError('not a handover code')
  const bytes = await hkdf(utf8(canonical), salt, 'merit/1/handover', 32)
  try {
    return await crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
  } finally {
    bytes.fill(0)
  }
}
