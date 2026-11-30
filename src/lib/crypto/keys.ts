import { open, seal } from '@/lib/crypto/envelope'

/**
 * The account's data key: one random AES-GCM key per account that encrypts
 * every row. It is never stored as it is, only wrapped, once by the key from
 * the password, once by the operator's recovery key (`escrow.ts`), and for the
 * length of a recovery by a one-time handover code (`handover.ts`).
 *
 * A changed password re-wraps the same data key, so nothing already encrypted
 * has to be touched.
 */

export type WrapSlot = 'password' | 'handover'

/** Ties a wrapped key to its slot and its account, so it cannot be swapped. */
export const wrapScope = (slot: WrapSlot, userId: string) => `dek/${slot}/${userId}`

/** Extractable only so it can be wrapped once; keep the wrapped copies, drop this. */
export function generateDataKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
}

export async function wrapDataKey(dataKey: CryptoKey, wrappingKey: CryptoKey, slot: WrapSlot, userId: string): Promise<string> {
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', dataKey))
  try {
    return await seal(wrappingKey, wrapScope(slot, userId), raw)
  } finally {
    raw.fill(0)
  }
}

/**
 * Non-extractable unless asked: the key kept on the device can encrypt and
 * decrypt but cannot be read back out of the browser. Only a password change
 * or a recovery asks for an extractable one, to wrap it again.
 */
export async function unwrapDataKey(
  wrapped: string,
  wrappingKey: CryptoKey,
  slot: WrapSlot,
  userId: string,
  { extractable = false }: { extractable?: boolean } = {},
): Promise<CryptoKey> {
  const raw = await open(wrappingKey, wrapScope(slot, userId), wrapped)
  try {
    return await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, extractable, ['encrypt', 'decrypt'])
  } finally {
    raw.fill(0)
  }
}
