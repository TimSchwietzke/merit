import { describe, expect, it } from 'vitest'

/**
 * Every table a migration creates in `public` is granted to `authenticated` in
 * that same migration.
 *
 * The local Supabase grants new tables to everyone by default; the production
 * project does not. A forgotten grant therefore passes every local test and
 * breaks production, which is what happened with `user_keys`. This reads the
 * migrations themselves, so it fails here instead.
 */
const migrations = import.meta.glob('/supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>

describe('migrations', () => {
  it('found the migration files', () => {
    expect(Object.keys(migrations).length).toBeGreaterThan(10)
  })

  const all = Object.values(migrations).join('\n').toLowerCase()

  for (const [path, sql] of Object.entries(migrations)) {
    const created = [...sql.toLowerCase().matchAll(/create table (?:if not exists )?public\.(\w+)/g)].map((m) => m[1])
    for (const table of created) {
      it(`${path.split('/').pop()} grants public.${table} to authenticated`, () => {
        const granted = new RegExp(`grant [a-z, ]+ on (?:table )?public\\.${table} to [a-z, ]*authenticated`)
        expect(all).toMatch(granted)
      })
    }
  }
})
