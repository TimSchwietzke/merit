import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'

import { useSession } from '@/features/auth/useSession'
import { VaultContext, type VaultState } from '@/features/vault/useVault'
import { canSetUp, deviceKey, fetchKeys, forgetTypedPassword, signInInProgress, VaultFailure } from '@/lib/vault'

/**
 * The account's key, for the whole app, read once per session.
 *
 * The device is asked first, so a phone that has unlocked before opens without
 * the network. Only a device without a key asks the server whether the account
 * has keys at all, which decides between setting up and unlocking.
 */
export function VaultProvider({ children }: { children: ReactNode }) {
  const { session } = useSession()
  const userId = session?.user.id ?? null

  const [state, setState] = useState<{
    for: string | null
    status: VaultState['status']
    dataKey: CryptoKey | null
    reason?: VaultState['reason']
  }>({ for: null, status: 'loading', dataKey: null })
  const [reads, setReads] = useState(0)
  const refresh = useCallback(() => setReads((n) => n + 1), [])

  useEffect(() => {
    if (!userId) {
      forgetTypedPassword()
      return
    }
    let active = true

    void (async () => {
      // A sign-in that is still storing the key is waited for, or the unlock
      // screen would show for the moment in between.
      await signInInProgress()?.catch(() => undefined)

      const local = await deviceKey(userId).catch(() => null)
      if (local) {
        if (active) setState({ for: userId, status: 'ready', dataKey: local })
        return
      }
      try {
        const row = await fetchKeys(userId)
        if (!active) return
        const needsSetup = !row || !row.auth_upgraded_at
        // A production build still carrying the placeholder recovery key cannot
        // set anybody up (lib/vault refuses). Rather than holding everyone on a
        // screen they cannot leave, it lets them in without keys, as before.
        // Nothing reads the key yet; the release that encrypts rows removes this.
        if (needsSetup && !canSetUp()) {
          setState({ for: userId, status: 'ready', dataKey: null })
          return
        }
        setState({ for: userId, status: needsSetup ? 'setup' : 'unlock', dataKey: null })
      } catch (failure) {
        const reason = failure instanceof VaultFailure && failure.reason === 'offline' ? 'offline' : 'failed'
        if (active) setState({ for: userId, status: 'error', dataKey: null, reason })
      }
    })()

    return () => {
      active = false
    }
  }, [userId, reads])

  const value = useMemo<VaultState>(
    () =>
      state.for === userId && userId
        ? { status: state.status, dataKey: state.dataKey, reason: state.reason ?? null, refresh }
        : { status: 'loading', dataKey: null, reason: null, refresh },
    [state, userId, refresh],
  )

  return <VaultContext.Provider value={value}>{children}</VaultContext.Provider>
}
