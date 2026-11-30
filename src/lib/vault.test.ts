import { describe, expect, it } from 'vitest'

import { parseKdfParams, slotsOf, type UserKeys } from '@/lib/vault'

const row = (overrides: Partial<UserKeys> = {}): UserKeys => ({
  user_id: 'u',
  kdf_params: { kdf: 'argon2id', memoryKiB: 65536, iterations: 3, parallelism: 1 },
  kdf_salt: 'current-salt',
  dek_by_password: 'current-wrap',
  dek_by_escrow: 'escrow',
  next_kdf_params: null,
  next_kdf_salt: null,
  next_dek_by_password: null,
  auth_upgraded_at: '2026-12-01T00:00:00Z',
  ...overrides,
})

describe('parseKdfParams', () => {
  it('reads what merit writes', () => {
    expect(parseKdfParams({ kdf: 'argon2id', memoryKiB: 65536, iterations: 3, parallelism: 1 })).toEqual({
      kdf: 'argon2id',
      memoryKiB: 65536,
      iterations: 3,
      parallelism: 1,
    })
    expect(parseKdfParams({ kdf: 'pbkdf2-sha256', iterations: 600000 })).toEqual({
      kdf: 'pbkdf2-sha256',
      iterations: 600000,
    })
  })

  it('refuses anything else instead of guessing', () => {
    expect(parseKdfParams(null)).toBeNull()
    expect(parseKdfParams('argon2id')).toBeNull()
    expect(parseKdfParams({ kdf: 'scrypt', iterations: 3 })).toBeNull()
    expect(parseKdfParams({ kdf: 'argon2id', memoryKiB: '65536', iterations: 3, parallelism: 1 })).toBeNull()
    expect(parseKdfParams({ kdf: 'argon2id', memoryKiB: 65536, iterations: 0, parallelism: 1 })).toBeNull()
    expect(parseKdfParams({ kdf: 'pbkdf2-sha256', iterations: 1.5 })).toBeNull()
  })

  it('drops fields it does not know', () => {
    expect(parseKdfParams({ kdf: 'pbkdf2-sha256', iterations: 1, extra: 'x' })).toEqual({
      kdf: 'pbkdf2-sha256',
      iterations: 1,
    })
  })
})

describe('slotsOf', () => {
  it('offers the current slot alone when no change is in flight', () => {
    expect(slotsOf(row()).map((slot) => slot.slot)).toEqual(['current'])
  })

  it('offers current first, then next, while a password change is in flight', () => {
    const slots = slotsOf(
      row({
        next_kdf_params: { kdf: 'argon2id', memoryKiB: 65536, iterations: 3, parallelism: 1 },
        next_kdf_salt: 'next-salt',
        next_dek_by_password: 'next-wrap',
      }),
    )
    expect(slots.map((slot) => [slot.slot, slot.salt, slot.wrapped])).toEqual([
      ['current', 'current-salt', 'current-wrap'],
      ['next', 'next-salt', 'next-wrap'],
    ])
  })

  it('ignores a half-written next slot', () => {
    expect(slotsOf(row({ next_kdf_salt: 'next-salt' })).map((slot) => slot.slot)).toEqual(['current'])
  })
})
