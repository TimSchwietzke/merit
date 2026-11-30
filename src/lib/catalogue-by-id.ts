import { supabase } from '@/lib/supabase'

/**
 * Catalogue entries by id, remembered for the life of the page.
 *
 * Log rows will soon carry an encrypted food or exercise id the database
 * cannot join on (docs/specs/encryption.md), so every screen reads its own
 * rows first and resolves the ids here. The catalogue is shared and changes
 * rarely, and the same foods come up on every screen, so each entry is fetched
 * once per page load.
 *
 * An id that is not found is left out, which is what the `!inner` embeds did:
 * a row whose catalogue entry is gone is not shown.
 */

type Table = 'foods' | 'exercises'
const cache = new Map<string, Map<string, unknown>>()
const CHUNK = 500

export async function catalogueByIds<T extends { id: string }>(
  table: Table,
  columns: string,
  ids: Iterable<string>,
): Promise<Map<string, T>> {
  const key = `${table}:${columns}`
  const known = (cache.get(key) ?? new Map<string, unknown>()) as Map<string, T>
  cache.set(key, known)

  const wanted = [...new Set(ids)]
  const missing = wanted.filter((id) => !known.has(id))

  for (let start = 0; start < missing.length; start += CHUNK) {
    const { data, error } = await supabase
      .rpc(table === 'foods' ? 'foods_by_ids' : 'exercises_by_ids', { ids: missing.slice(start, start + CHUNK) })
      .select(columns)
    if (error || !data) throw error ?? new Error(`${table} by id: no rows`)
    for (const row of data as unknown as T[]) known.set(row.id, row)
  }

  const found = new Map<string, T>()
  for (const id of wanted) {
    const row = known.get(id)
    if (row) found.set(id, row)
  }
  return found
}

/**
 * Rows with their catalogue entry attached under `as`, the shape the embeds
 * used to return, so nothing that reads the rows has to change. Rows whose
 * entry is not found are dropped.
 */
export async function withCatalogue<R extends Record<string, unknown>, K extends string, T extends { id: string }>(
  rows: R[],
  table: Table,
  columns: string,
  idOf: (row: R) => string,
  as: K,
): Promise<(R & Record<K, T>)[]> {
  const entries = await catalogueByIds<T>(table, columns, rows.map(idOf))
  const out: (R & Record<K, T>)[] = []
  for (const row of rows) {
    const entry = entries.get(idOf(row))
    if (entry) out.push({ ...row, [as]: entry } as R & Record<K, T>)
  }
  return out
}

/** Tests only: forget what was fetched. */
export function forgetCatalogue() {
  cache.clear()
}
