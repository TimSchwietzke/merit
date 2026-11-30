import { useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Outlet } from 'react-router-dom'

import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useSession } from '@/features/auth/useSession'
import { useVault } from '@/features/vault/useVault'
import { forgetDevice } from '@/lib/offline/db'
import { passwordProblem } from '@/lib/password'
import { supabase } from '@/lib/supabase'
import { passwordTypedAtSignIn, setUp, unlock, VaultFailure, type VaultError } from '@/lib/vault'

/**
 * Between being signed in and using the app: the account's key has to be on
 * this device (docs/specs/encryption.md). Inside RequireAuth, because it needs
 * an account; in front of consent and the first-run setup, because those are
 * the first things the account writes.
 */
export function VaultGate() {
  const { status } = useVault()

  // Nothing while it is read, like the other gates: usually the answer is on
  // the device and arrives within a frame.
  if (status === 'loading') return null
  if (status === 'ready') return <Outlet />
  if (status === 'setup') return <SetupScreen />
  if (status === 'unlock') return <UnlockScreen />
  return <VaultUnavailable />
}

function Frame({ children }: { children: ReactNode }) {
  return <main className="mx-auto flex min-h-[100dvh] w-full max-w-[400px] flex-col justify-center px-4 py-10">{children}</main>
}

function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  autoComplete: 'current-password' | 'new-password'
}) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="password"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoComplete={autoComplete}
      />
    </div>
  )
}

/** Signing out is always a way off these screens. */
function SignOut() {
  const { t } = useTranslation()
  const [pending, setPending] = useState(false)
  return (
    <Button
      variant="quiet"
      pending={pending}
      className="mt-3 w-full"
      onClick={async () => {
        setPending(true)
        await forgetDevice()
        const { error } = await supabase.auth.signOut()
        if (error) setPending(false)
      }}
    >
      {pending ? t('pages.account.account.signingOut') : t('pages.account.account.signOut')}
    </Button>
  )
}

const reasonOf = (failure: unknown): VaultError => (failure instanceof VaultFailure ? failure.reason : 'failed')

/** One sentence per reason, the same wording the rest of the app uses for it. */
function useMessage() {
  const { t } = useTranslation()
  return (reason: VaultError) => {
    switch (reason) {
      case 'wrongCurrent':
        return t('pages.account.profile.password.wrongCurrent')
      case 'offline':
        return t('auth.errors.offline')
      case 'wrongPassword':
        return t('vault.errors.wrongPassword')
      case 'samePassword':
        return t('vault.errors.samePassword')
      case 'notReady':
        return t('vault.errors.notReady')
      default:
        return t('vault.errors.failed')
    }
  }
}

/** AC5: the account chooses its own password once, and that makes its keys. */
function SetupScreen() {
  const { t } = useTranslation()
  const message = useMessage()
  const { session } = useSession()
  const { refresh } = useVault()

  // Typed at sign-in a moment ago, or this is a device that was already signed
  // in: then the current password is asked for here.
  const [typed] = useState(passwordTypedAtSignIn)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [repeat, setRepeat] = useState('')
  const [pending, setPending] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const local = passwordProblem(next, repeat)
    if (local) {
      setProblem(t(`pages.account.profile.password.${local}`))
      return
    }
    setPending(true)
    setProblem(null)
    try {
      await setUp(session!.user.id, session!.user.email ?? '', next, typed ?? current)
      refresh()
    } catch (failure) {
      setProblem(message(reasonOf(failure)))
      setPending(false)
    }
  }

  return (
    <Frame>
      <PageHeader title={t('vault.setup.title')} lead={t('vault.setup.lead')} />
      <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
        {typed === null ? (
          <PasswordField id="current-password" label={t('pages.account.profile.password.current')} value={current} onChange={setCurrent} autoComplete="current-password" />
        ) : null}
        <PasswordField id="new-password" label={t('pages.account.profile.password.field')} value={next} onChange={setNext} autoComplete="new-password" />
        <PasswordField id="repeat-password" label={t('pages.account.profile.password.repeat')} value={repeat} onChange={setRepeat} autoComplete="new-password" />
        {problem ? (
          <p role="alert" className="text-sm text-danger">
            {problem}
          </p>
        ) : null}
        <Button type="submit" variant="primary" pending={pending} className="w-full">
          {pending ? t('vault.setup.saving') : t('vault.setup.save')}
        </Button>
      </form>
      <SignOut />
    </Frame>
  )
}

/** AC12: a signed-in device without the key yet. */
function UnlockScreen() {
  const { t } = useTranslation()
  const message = useMessage()
  const { session } = useSession()
  const { refresh } = useVault()
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [problem, setProblem] = useState<VaultError | null>(null)

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setPending(true)
    setProblem(null)
    try {
      await unlock(session!.user.id, password)
      refresh()
    } catch (failure) {
      setProblem(reasonOf(failure))
      setPending(false)
    }
  }

  return (
    <Frame>
      <PageHeader title={t('vault.unlock.title')} lead={t('vault.unlock.lead')} />
      <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
        <PasswordField id="password" label={t('auth.signIn.password')} value={password} onChange={setPassword} autoComplete="current-password" />
        {problem ? (
          <p role="alert" className="text-sm text-danger">
            {message(problem)}
          </p>
        ) : null}
        <Button type="submit" variant="primary" pending={pending} className="w-full">
          {pending ? t('vault.unlock.pending') : t('vault.unlock.submit')}
        </Button>
      </form>
      <SignOut />
    </Frame>
  )
}

/** No key on the device, and the server either unreachable or not answering. */
function VaultUnavailable() {
  const { t } = useTranslation()
  const { refresh, reason } = useVault()
  return (
    <Frame>
      {reason === 'offline' ? (
        <PageHeader title={t('vault.unavailable.title')} lead={t('vault.unavailable.lead')} />
      ) : (
        <PageHeader title={t('vault.unavailable.failedTitle')} lead={t('vault.errors.failed')} />
      )}
      <Button variant="primary" className="w-full" onClick={refresh}>
        {t('vault.unavailable.retry')}
      </Button>
      <SignOut />
    </Frame>
  )
}
