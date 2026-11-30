import '@tanstack/react-start/server-only'
import { houseIdFor } from '../../config/auction-houses.ts'
import { REGIONS } from '../../config/regions.ts'
import type { Faction, HouseRuleset, Region } from '../../lib/search.ts'
import type { ItemHistory } from '../types.ts'

export interface HistoryArgs {
  region: Region
  ruleset: HouseRuleset
  faction: Faction
  itemId: number
}

// INDEXED BY: see gotchas.md. Bare columns come from the max(updated_at) row,
// the last scan of each day (D1 keeps one a day, this stays right with more).
export const HOUSE_HISTORY_SQL = `SELECT day, max(updated_at) AS updated_at, market_value, NULLIF(historical, 0) AS historical
  FROM realm_snapshots INDEXED BY realm_snapshots_item
  WHERE item_id = ?1 AND region = ?2 AND realm = ?3 AND faction = ?4 AND day >= ?5 - 89
  GROUP BY day ORDER BY day`

// ?2 is a JSON list of the other regions: an IN list keeps the day clamp in the seek
export const OTHER_REGIONS_SQL = `SELECT region, day, max(updated_at) AS updated_at, market_value
  FROM realm_snapshots INDEXED BY realm_snapshots_item
  WHERE item_id = ?1 AND region IN (SELECT value FROM json_each(?2)) AND realm = ?3 AND faction = ?4 AND day >= ?5 - 89 AND market_value > 0
  GROUP BY region, day ORDER BY region, day`

// ah_daily primary key prefix (region, item_id, house_id)
const LIVE_HISTORY_SQL = `SELECT day, min_buyout, quantity FROM ah_daily
  WHERE region = ?1 AND item_id = ?2 AND house_id = ?3 AND day >= ?4 - 89 ORDER BY day`

// region-wide sales, clamped to the region file's own last 90 days
export const SALES_HISTORY_SQL = `SELECT day, sold_per_day, sale_rate
  FROM region_snapshots INDEXED BY region_snapshots_item
  WHERE item_id = ?1 AND region = ?2
    AND day >= (SELECT max(day) FROM region_snapshots WHERE region = ?2) - 89
  ORDER BY day`

/** Always the full 90-day window for one item in one house; the cards filter ranges in render. */
export async function itemHistory(
  db: D1Database,
  { region, ruleset, faction, itemId }: HistoryArgs,
  nowMs: number,
): Promise<ItemHistory> {
  const today = Math.floor(nowMs / 86_400_000)
  const [own, others, live, sales] = await db.batch<
    Record<string, number | string | null>
  >([
    db.prepare(HOUSE_HISTORY_SQL).bind(itemId, region, ruleset, faction, today),
    db
      .prepare(OTHER_REGIONS_SQL)
      .bind(
        itemId,
        JSON.stringify(REGIONS.filter((r) => r !== region)),
        ruleset,
        faction,
        today,
      ),
    db
      .prepare(LIVE_HISTORY_SQL)
      // no house has id 0: an unknown house reads nothing
      .bind(region, itemId, houseIdFor(ruleset, faction) ?? 0, today),
    db.prepare(SALES_HISTORY_SQL).bind(itemId, region),
  ])

  const grouped = new Map<Region, { day: number; mv: number }[]>()
  for (const r of others.results) {
    const list = grouped.get(r.region as Region) ?? []
    list.push({ day: r.day as number, mv: r.market_value as number })
    grouped.set(r.region as Region, list)
  }
  return {
    points: own.results.map((r) => ({
      day: r.day as number,
      mv: r.market_value as number,
      hist: r.historical as number | null,
    })),
    live: live.results.map((r) => ({
      day: r.day as number,
      minBuyout: (r.min_buyout as number) > 0 ? (r.min_buyout as number) : null,
      quantity: r.quantity as number,
    })),
    sales: sales.results.map((r) => ({
      day: r.day as number,
      spd: r.sold_per_day as number,
      saleRate: r.sale_rate as number,
    })),
    others: [...grouped].map(([r, pts]) => ({ region: r, points: pts })),
  }
}
