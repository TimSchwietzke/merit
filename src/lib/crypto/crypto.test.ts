import { describe, expect, it } from 'vitest'

import { fromBase64Url, randomBytes, toBase64Url, utf8 } from '@/lib/crypto/encoding'
import { ENVELOPE_PATTERN, EnvelopeError, open, openJson, pad, seal, sealJson } from '@/lib/crypto/envelope'
import {
  generateEscrowKeyPair,
  importEscrowPrivateKey,
  importEscrowPublicKey,
  openFromEscrow,
  sealForEscrow,
} from '@/lib/crypto/escrow'
import { generateHandoverCode, handoverKey, normaliseHandoverCode } from '@/lib/crypto/handover'
import {
  AUTH_SECRET_PREFIX,
  DEFAULT_KDF,
  deriveMasterKey,
  hkdf,
  isStrongEnough,
  passwordKeys,
  type KdfParams,
} from '@/lib/crypto/kdf'
import { generateDataKey, unwrapDataKey, wrapDataKey } from '@/lib/crypto/keys'

const hex = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
const fromHex = (text: string) => new Uint8Array(text.match(/../g)!.map((pair) => parseInt(pair, 16)))

/** Cheap enough for a test run; real accounts use DEFAULT_KDF. */
const FAST: KdfParams = { kdf: 'argon2id', memoryKiB: 1024, iterations: 2, parallelism: 1 }
const SALT = fromHex('000102030405060708090a0b0c0d0e0f')
const USER = '7e570000-0000-0000-0000-0000000000a1'
const OTHER = '7e570000-0000-0000-0000-0000000000b2'

describe('base64url', () => {
  it('round-trips every byte value, unpadded and URL-safe', () => {
    const bytes = new Uint8Array(256).map((_, index) => index)
    const text = toBase64Url(bytes)
    expect(text).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(fromBase64Url(text)).toEqual(bytes)
  })

  it('refuses what is not base64url', () => {
    expect(() => fromBase64Url('a+b/')).toThrow()
    expect(() => fromBase64Url('abcde')).toThrow()
  })
})

describe('key derivation', () => {
  it('computes Argon2id to the reference test vector', async () => {
    // The Argon2 reference implementation's vector ("password", "somesalt",
    // t=2, m=64 MiB, p=1), which Node's OpenSSL Argon2 reproduces too.
    const key = await deriveMasterKey('password', utf8('somesalt'), {
      kdf: 'argon2id',
      memoryKiB: 65536,
      iterations: 2,
      parallelism: 1,
    })
    expect(hex(key)).toBe('09316115d5cf24ed5a15a31a3ba326e5cf32edc24702987c02b6566f61913cf7')
  }, 20_000)

  it('computes Argon2id at the test setting as OpenSSL does', async () => {
    const key = await deriveMasterKey('correct horse', SALT, FAST)
    expect(hex(key)).toBe('77237b8a217dfd77699617e3893817f9fa215bff881849f3c007154da0b4788d')
  })

  it('computes PBKDF2-SHA256 to the published test vector', async () => {
    const key = await deriveMasterKey('password', utf8('salt'), { kdf: 'pbkdf2-sha256', iterations: 1 })
    expect(hex(key)).toBe('120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b')
  })

  it('computes HKDF to RFC 5869, test case 1', async () => {
    const okm = await hkdf(
      fromHex('0b'.repeat(22)),
      fromHex('000102030405060708090a0b0c'),
      fromHex('f0f1f2f3f4f5f6f7f8f9'),
      42,
    )
    expect(hex(okm)).toBe(
      '3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865',
    )
  })

  it('gives the same key for "ä" typed composed or decomposed', async () => {
    const composed = await deriveMasterKey('märz', SALT, FAST)
    const decomposed = await deriveMasterKey('märz', SALT, FAST)
    expect(hex(composed)).toBe(hex(decomposed))
  })

  it('gives another key for another salt', async () => {
    const one = await deriveMasterKey('correct horse', SALT, FAST)
    const two = await deriveMasterKey('correct horse', randomBytes(16), FAST)
    expect(hex(one)).not.toBe(hex(two))
  })

  it('splits into an auth secret Supabase accepts, and a key that is not it', async () => {
    const keys = await passwordKeys('correct horse', SALT, FAST)
    expect(keys.authSecret.startsWith(AUTH_SECRET_PREFIX)).toBe(true)
    expect(keys.authSecret).toHaveLength(47)
    // Deterministic, so the same password signs in again.
    expect((await passwordKeys('correct horse', SALT, FAST)).authSecret).toBe(keys.authSecret)
    expect((await passwordKeys('correct horsf', SALT, FAST)).authSecret).not.toBe(keys.authSecret)
    // The wrapping key is a different derivation: the auth secret's bytes do
    // not open what the wrapping key sealed.
    const sealed = await seal(keys.kek, 'probe', utf8('x'))
    const authAsKey = await crypto.subtle.importKey(
      'raw',
      fromBase64Url(keys.authSecret.slice(AUTH_SECRET_PREFIX.length)),
      'AES-GCM',
      false,
      ['decrypt'],
    )
    await expect(open(authAsKey, 'probe', sealed)).rejects.toThrow(EnvelopeError)
  })

  it('runs at the real setting, 64 MiB, without running out of memory', async () => {
    const key = await deriveMasterKey('correct horse', SALT, DEFAULT_KDF)
    expect(key).toHaveLength(32)
  }, 20_000)

  it('only writes parameters above the floor', () => {
    expect(isStrongEnough(DEFAULT_KDF)).toBe(true)
    expect(isStrongEnough(FAST)).toBe(false)
    expect(isStrongEnough({ kdf: 'pbkdf2-sha256', iterations: 600_000 })).toBe(true)
    expect(isStrongEnough({ kdf: 'pbkdf2-sha256', iterations: 100_000 })).toBe(false)
  })
})

describe('envelope', () => {
  const key = () => generateDataKey()

  it('round-trips a row', async () => {
    const k = await key()
    const row = { weight_kg: 82.45, body_fat_pct: null, note: 'nach dem Training' }
    const sealed = await sealJson(k, `weight_logs/${USER}/2026-11-30`, row)
    expect(sealed).toMatch(ENVELOPE_PATTERN)
    expect(await openJson(k, `weight_logs/${USER}/2026-11-30`, sealed)).toEqual(row)
  })

  it('never produces the same ciphertext twice', async () => {
    const k = await key()
    expect(await sealJson(k, 's', { a: 1 })).not.toBe(await sealJson(k, 's', { a: 1 }))
  })

  it('pads, so a 70 kg and a 100.25 kg row are the same length', async () => {
    const k = await key()
    const short = await sealJson(k, 's', { weight_kg: 70 })
    const long = await sealJson(k, 's', { weight_kg: 100.25 })
    expect(short.length).toBe(long.length)
    expect(utf8(pad('{"a":1}')).length % 32).toBe(0)
    expect(utf8(pad('ä'.repeat(16))).length % 32).toBe(0)
  })

  it('does not open in another row, with another key, or after tampering', async () => {
    const k = await key()
    const sealed = await sealJson(k, 'food_logs/row-1', { quantity_g: 150 })
    await expect(openJson(k, 'food_logs/row-2', sealed)).rejects.toThrow(EnvelopeError)
    await expect(openJson(await key(), 'food_logs/row-1', sealed)).rejects.toThrow(EnvelopeError)

    const [version, iv, body] = sealed.split('.')
    const flip = (text: string) => (text[0] === 'A' ? 'B' : 'A') + text.slice(1)
    await expect(openJson(k, 'food_logs/row-1', `${version}.${flip(iv)}.${body}`)).rejects.toThrow(EnvelopeError)
    await expect(openJson(k, 'food_logs/row-1', `${version}.${iv}.${flip(body)}`)).rejects.toThrow(EnvelopeError)
    await expect(openJson(k, 'food_logs/row-1', 'not an envelope')).rejects.toThrow(EnvelopeError)
  })
})

describe('data key', () => {
  it('is wrapped by the password and unwrapped by the same password only', async () => {
    const dataKey = await generateDataKey()
    const { kek } = await passwordKeys('correct horse', SALT, FAST)
    const wrapped = await wrapDataKey(dataKey, kek, 'password', USER)

    const again = await unwrapDataKey(wrapped, (await passwordKeys('correct horse', SALT, FAST)).kek, 'password', USER)
    const row = await sealJson(dataKey, 'r', { reps: 8 })
    expect(await openJson(again, 'r', row)).toEqual({ reps: 8 })

    const wrong = (await passwordKeys('correct horsf', SALT, FAST)).kek
    await expect(unwrapDataKey(wrapped, wrong, 'password', USER)).rejects.toThrow(EnvelopeError)
  })

  it('does not unwrap on another account or in another slot', async () => {
    const dataKey = await generateDataKey()
    const { kek } = await passwordKeys('correct horse', SALT, FAST)
    const wrapped = await wrapDataKey(dataKey, kek, 'password', USER)
    await expect(unwrapDataKey(wrapped, kek, 'password', OTHER)).rejects.toThrow(EnvelopeError)
    await expect(unwrapDataKey(wrapped, kek, 'handover', USER)).rejects.toThrow(EnvelopeError)
  })

  it('stays on the device: the unwrapped key cannot be exported', async () => {
    const dataKey = await generateDataKey()
    const { kek } = await passwordKeys('correct horse', SALT, FAST)
    const kept = await unwrapDataKey(await wrapDataKey(dataKey, kek, 'password', USER), kek, 'password', USER)
    expect(kept.extractable).toBe(false)
    await expect(crypto.subtle.exportKey('raw', kept)).rejects.toThrow()
  })
})

describe('recovery', () => {
  it('the operator key recovers a data key, for that account only', async () => {
    const pair = await generateEscrowKeyPair()
    const dataKey = await generateDataKey()
    const blob = await sealForEscrow(dataKey, pair.publicKey, USER)

    const recovered = await openFromEscrow(blob, pair.privateKey, USER)
    const row = await sealJson(dataKey, 'r', { kcal: 2100 })
    expect(await openJson(recovered, 'r', row)).toEqual({ kcal: 2100 })

    await expect(openFromEscrow(blob, pair.privateKey, OTHER)).rejects.toThrow(EnvelopeError)
    const stranger = await generateEscrowKeyPair()
    await expect(openFromEscrow(blob, stranger.privateKey, USER)).rejects.toThrow(EnvelopeError)
  }, 20_000)

  it('works from the forms the key is kept in: a JWK in the app, d on paper', async () => {
    const pair = await generateEscrowKeyPair()
    const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey)
    const { d } = await crypto.subtle.exportKey('jwk', pair.privateKey)
    expect(d).toHaveLength(43)

    const dataKey = await generateDataKey()
    const blob = await sealForEscrow(dataKey, await importEscrowPublicKey(publicJwk), USER)
    const fromPaper = await importEscrowPrivateKey({ ...publicJwk, d })
    const row = await sealJson(dataKey, 'r', { weight_kg: 81.2 })
    expect(await openJson(await openFromEscrow(blob, fromPaper, USER), 'r', row)).toEqual({ weight_kg: 81.2 })
  })

  it('never seals the same key the same way twice', async () => {
    const pair = await generateEscrowKeyPair()
    const dataKey = await generateDataKey()
    expect(await sealForEscrow(dataKey, pair.publicKey, USER)).not.toBe(await sealForEscrow(dataKey, pair.publicKey, USER))
  })

  it('hands the key back through a one-time code, end to end', async () => {
    // Operator side: open from escrow, wrap under a fresh code.
    const pair = await generateEscrowKeyPair()
    const dataKey = await generateDataKey()
    const row = await sealJson(dataKey, 'r', { note: 'Kniebeugen' })
    const blob = await sealForEscrow(dataKey, pair.publicKey, USER)
    const code = generateHandoverCode()
    const salt = randomBytes(16)
    const handed = await wrapDataKey(await openFromEscrow(blob, pair.privateKey, USER), await handoverKey(code, salt), 'handover', USER)

    // The person's phone: the code as read out, lower case and with an O for a 0.
    const typed = code.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o')
    const back = await unwrapDataKey(handed, await handoverKey(typed, salt), 'handover', USER, { extractable: true })
    expect(await openJson(back, 'r', row)).toEqual({ note: 'Kniebeugen' })

    // Then wrapped again under the new password, as a password change would.
    const { kek } = await passwordKeys('neues passwort', SALT, FAST)
    const rewrapped = await wrapDataKey(back, kek, 'password', USER)
    expect(await openJson(await unwrapDataKey(rewrapped, kek, 'password', USER), 'r', row)).toEqual({ note: 'Kniebeugen' })
  }, 20_000)

  it('writes codes that read cleanly and forgives look-alikes', () => {
    const code = generateHandoverCode()
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){5}$/)
    expect(generateHandoverCode()).not.toBe(code)
    expect(normaliseHandoverCode('abcd efgh jkmn pqrs tvwx yz01')).toBe('ABCD-EFGH-JKMN-PQRS-TVWX-YZ01')
    expect(normaliseHandoverCode('oooo-iiii-llll-0000-1111-2222')).toBe('0000-1111-1111-0000-1111-2222')
    expect(normaliseHandoverCode('ABCD-EFGH')).toBeNull()
    expect(normaliseHandoverCode('UUUU-UUUU-UUUU-UUUU-UUUU-UUUU')).toBeNull()
  })
})
