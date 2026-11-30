import { createContext, useContext } from 'react'

/**
 * Where this device stands with the account's key (docs/specs/encryption.md).
 *
 *   loading  being read from the device, and if need be from the server
 *   setup    the account has no keys yet: choose your own password (AC5)
 *   unlock   it has keys, this device does not: enter the password (AC12)
 *   ready    the data key is on this device
 *   error    neither the device nor the server could say
 */
export interface VaultState {
  status: 'loading' | 'setup' | 'unlock' | 'ready' | 'error'
  /** Present when `ready`. Non-extractable: it encrypts and decrypts, nothing more. */
  dataKey: CryptoKey | null
  /** Why, when `error`: no connection, or a server that answered with an error. */
  reason: 'offline' | 'failed' | null
  /** Read again, after a setup, an unlock, or a retry. */
  refresh: () => void
}

export const VaultContext = createContext<VaultState | null>(null)

export function useVault(): VaultState {
  const state = useContext(VaultContext)
  if (!state) throw new Error('useVault must be used inside <VaultProvider>.')
  return state
}
