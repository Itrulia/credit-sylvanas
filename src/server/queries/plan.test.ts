import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { DAILY_CHANGE_SQL } from './heatmap.ts'
import {
  HOUSE_HISTORY_SQL,
  OTHER_REGIONS_SQL,
  SALES_HISTORY_SQL,
} from './history.ts'
import { REGION_SALES_SQL, TSM_SQL } from './item.ts'
import { RISING_DAYS_SQL, RISING_SQL } from './rising.ts'
import { REGIONS_SQL } from './status.ts'

// Without sqlite_stat1 the planner picks the (region, day, item_id) primary key
// and reads the whole 90-day region block per item. Pin the item index.
async function plan(sql: string, ...binds: unknown[]): Promise<string> {
  const rows = await env.DB.prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .bind(...binds)
    .all<{ detail: string }>()
  return rows.results.map((r) => r.detail).join('\n')
}

describe('item-scoped region_snapshots reads use the item index', () => {
  it.each([
    ['sales history', SALES_HISTORY_SQL, [1, 'us']],
    ['region sales', REGION_SALES_SQL, [1, 'us']],
    ['daily change', DAILY_CHANGE_SQL, ['us', '[1,2]']],
    ['rising sales baseline', RISING_SQL, ['us']],
  ] as const)('%s', async (_, sql, binds) => {
    const detail = await plan(sql, ...binds)
    expect(detail).toMatch(
      /SEARCH (region_snapshots|h) USING (COVERING )?INDEX region_snapshots_item/,
    )
  })
})

// realm_snapshots grows by one row per item, house and day; its primary key
// leads with the house, so an item's reads across houses pin the item index
describe('item-scoped realm_snapshots reads use the item index', () => {
  it.each([
    [
      'current, every house',
      TSM_SQL,
      [1, 20_000, '["us","eu"]', '["pvp","normal"]'],
    ],
    ['house history', HOUSE_HISTORY_SQL, [1, 'us', 'pvp', 'alliance', 20_000]],
    [
      'other regions',
      OTHER_REGIONS_SQL,
      [1, '["eu"]', 'pvp', 'alliance', 20_000],
    ],
  ] as const)('%s', async (_, sql, binds) => {
    // the day clamp is part of the seek, so old days are never read
    expect(await plan(sql, ...binds)).toMatch(
      /SEARCH realm_snapshots USING INDEX realm_snapshots_item \(item_id=\? AND region=\? AND realm=\? AND faction=\? AND day>\?\)/,
    )
  })
})

describe('status reads', () => {
  // imports is never pruned and grows with every realm scan
  it('use the imports status index', async () => {
    expect(await plan(REGIONS_SQL)).toMatch(/INDEX imports_status/)
  })
})

describe('rising day count', () => {
  it('probes the primary key per day instead of scanning the region', async () => {
    const detail = await plan(RISING_DAYS_SQL, 'us')
    expect(detail).not.toMatch(/SCAN region_snapshots/)
    expect(detail).toMatch(
      /SEARCH region_snapshots EXISTS USING PRIMARY KEY \(region=\? AND day=\?\)/,
    )
  })
})
