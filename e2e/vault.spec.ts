import type { Page, Request } from '@playwright/test'

import { fromBase64Url } from '../src/lib/crypto/encoding'
import { passwordKeys } from '../src/lib/crypto/kdf'
import { expect, stubBackend, test, VAULT_PASSWORD, vaultRow, waitForScreen } from './fixtures'

/**
 * Encryption on the device, the screens of it (docs/specs/encryption.md):
 * the one-time setup, unlocking a new device, and signing in without the
 * password ever leaving the phone.
 */

const GIVEN = 'given-by-the-owner'
const CHOSEN = 'only-i-know-this'
const USER = { id: '00000000-0000-4000-8000-000000000001', email: 'harness@merit.test' }

const session = () => ({
  access_token: 'harness-access-token',
  refresh_token: 'harness-refresh-token',
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: 4102444800,
  user: { id: USER.id, aud: 'authenticated', role: 'authenticated', email: USER.email, app_metadata: {}, user_metadata: {} },
})

/** Answers password sign-ins for the passwords given, and records every one tried. */
async function stubAuth(page: Page, accepted: string[]) {
  const tried: string[] = []
  const updated: string[] = []
  await page.route('**/auth/v1/token*', (route) => {
    const { password } = JSON.parse(route.request().postData() ?? '{}') as { password: string }
    tried.push(password)
    return accepted.includes(password)
      ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(session()) })
      : route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'invalid_credentials', message: 'Invalid login credentials' }),
        })
  })
  await page.route('**/auth/v1/user*', (route) => {
    if (route.request().method() === 'PUT') {
      const { password } = JSON.parse(route.request().postData() ?? '{}') as { password: string }
      updated.push(password)
      accepted.push(password)
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(session().user) })
  })
  return { tried, updated }
}

const userKeyWrites = (page: Page) => {
  const writes: { method: string; body: Record<string, unknown> }[] = []
  page.on('request', (request: Request) => {
    if (request.url().includes('/rest/v1/user_keys') && request.method() !== 'GET') {
      const body = JSON.parse(request.postData() ?? '{}')
      writes.push({ method: request.method(), body: Array.isArray(body) ? body[0] : body })
    }
  })
  return writes
}

test('a signed-in account without keys chooses its own password once, and gets in', async ({ page }) => {
  test.setTimeout(30_000)
  await page.setViewportSize({ width: 375, height: 812 })
  await stubBackend(page, { theme: 'light', locale: 'en', vault: 'setup' })
  const auth = await stubAuth(page, [GIVEN])
  const writes = userKeyWrites(page)

  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Choose your own password' })).toBeVisible()

  // Already signed in on this device before encryption existed, so the
  // current password is asked for here.
  await page.getByLabel('current password').fill(GIVEN)
  await page.getByLabel('new password', { exact: true }).fill(CHOSEN)
  await page.getByLabel('repeat new password').fill(CHOSEN)
  await page.getByRole('button', { name: 'Save password' }).click()

  await waitForScreen(page)
  await expect(page.getByRole('heading', { name: 'Choose your own password' })).toHaveCount(0)

  // The keys were written wrapped, never as they are, with Argon2id.
  const created = writes.find((write) => write.method === 'POST')!.body
  expect(created.kdf_params).toMatchObject({ kdf: 'argon2id', memoryKiB: 65536 })
  expect(created.dek_by_password).toMatch(/^1\.[\w-]{16}\.[\w-]{22,}$/)
  expect(created.dek_by_escrow).toMatch(/^e2\.[\w-]{87}\.1\./)
  expect(writes.some((write) => write.method === 'PATCH' && write.body.auth_upgraded_at)).toBe(true)

  // Supabase got a derived secret, never the chosen password.
  expect(auth.updated).toHaveLength(1)
  expect(auth.updated[0]).toMatch(/^Mm1!/)
  expect(auth.updated[0]).not.toContain(CHOSEN)
  expect(auth.tried).not.toContain(CHOSEN)
})

test('setup refuses the password the owner gave, and a short one', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await stubBackend(page, { theme: 'light', locale: 'en', vault: 'setup' })
  await stubAuth(page, [GIVEN])
  const writes = userKeyWrites(page)

  await page.goto('/')
  await page.getByLabel('current password').fill(GIVEN)
  await page.getByLabel('new password', { exact: true }).fill('short')
  await page.getByLabel('repeat new password').fill('short')
  await page.getByRole('button', { name: 'Save password' }).click()
  await expect(page.getByRole('alert')).toHaveText('At least eight characters.')

  await page.getByLabel('new password', { exact: true }).fill(GIVEN)
  await page.getByLabel('repeat new password').fill(GIVEN)
  await page.getByRole('button', { name: 'Save password' }).click()
  await expect(page.getByRole('alert')).toHaveText('That is the password you were given. Choose a different one.')
  expect(writes).toEqual([])
})

test('a new device asks for the password once, and a wrong one opens nothing', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await stubBackend(page, { theme: 'light', locale: 'de', vault: 'unlock' })

  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Gib dein Passwort ein' })).toBeVisible()

  await page.getByLabel('Passwort').fill('falsch-falsch')
  await page.getByRole('button', { name: 'Entsperren' }).click()
  await expect(page.getByRole('alert')).toHaveText('Das Passwort stimmt nicht.')

  await page.getByLabel('Passwort').fill(VAULT_PASSWORD)
  await page.getByRole('button', { name: 'Entsperren' }).click()
  await waitForScreen(page)
  await expect(page.getByRole('heading', { name: 'Gib dein Passwort ein' })).toHaveCount(0)

  // And it stays unlocked across a reload.
  await page.reload()
  await waitForScreen(page)
  await expect(page.getByRole('heading', { name: 'Gib dein Passwort ein' })).toHaveCount(0)
})

test('signing in sends a derived secret, never the password', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await stubBackend(page, { theme: 'light', locale: 'en', signedOut: true, vault: 'unlock' })
  const row = await vaultRow()
  const { authSecret } = await passwordKeys(VAULT_PASSWORD, fromBase64Url(row.kdf_salt), row.kdf_params)
  const auth = await stubAuth(page, [authSecret])
  await page.route('**/rest/v1/rpc/auth_params*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ legacy: false, slots: [{ kdf_params: row.kdf_params, kdf_salt: row.kdf_salt }] }),
    }),
  )

  await page.goto('/sign-in')
  await page.getByLabel('e-mail').fill(USER.email)
  await page.getByLabel('password').fill(VAULT_PASSWORD)
  await page.getByRole('button', { name: /sign in/i }).click()

  await waitForScreen(page)
  await expect(page).not.toHaveURL(/sign-in/)
  // Straight in: the device was unlocked on the way, so no unlock screen.
  await expect(page.getByRole('heading', { name: 'Enter your password' })).toHaveCount(0)
  expect(auth.tried).toEqual([authSecret])
  expect(auth.tried).not.toContain(VAULT_PASSWORD)
})

test('an account not set up yet signs in once with its old password, then sets up', async ({ page }) => {
  test.setTimeout(30_000)
  await page.setViewportSize({ width: 375, height: 812 })
  await stubBackend(page, { theme: 'light', locale: 'en', signedOut: true, vault: 'setup' })
  const auth = await stubAuth(page, [GIVEN])
  await page.route('**/rest/v1/rpc/auth_params*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        legacy: true,
        slots: [{ kdf_params: { kdf: 'argon2id', memoryKiB: 65536, iterations: 3, parallelism: 1 }, kdf_salt: 'x'.repeat(22) }],
      }),
    }),
  )

  await page.goto('/sign-in')
  await page.getByLabel('e-mail').fill(USER.email)
  await page.getByLabel('password').fill(GIVEN)
  await page.getByRole('button', { name: /sign in/i }).click()

  // Typed a moment ago, so not asked for again.
  await expect(page.getByRole('heading', { name: 'Choose your own password' })).toBeVisible()
  await expect(page.getByLabel('current password')).toHaveCount(0)
  await page.getByLabel('new password', { exact: true }).fill(CHOSEN)
  await page.getByLabel('repeat new password').fill(CHOSEN)
  await page.getByRole('button', { name: 'Save password' }).click()

  await waitForScreen(page)
  await expect(page.getByRole('heading', { name: 'Choose your own password' })).toHaveCount(0)
  expect(auth.tried[0]).toBe(GIVEN)
  expect(auth.updated[0]).toMatch(/^Mm1!/)
})
