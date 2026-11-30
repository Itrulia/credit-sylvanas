import '@tanstack/react-start/server-only'
import { AUCTION_HOUSES, houseIdFor } from '../../config/auction-houses.ts'
import { REGIONS } from '../../config/regions.ts'
import { median } from '../../lib/median.ts'
import type { Faction, HouseRuleset, Region } from '../../lib/search.ts'
import type { HousePrice, ItemResult, RegionCell } from '../types.ts'

export interface ItemArgs {
  region: Region
  ruleset: HouseRuleset
  faction: Faction
  itemId: number
}

interface TsmRow {
  region: Region
  realm: string
  faction: Faction
  updated_at: number
  day: number
  market_value: number
  historical: number | null
  recent: number | null
  min_buyout: number | null
}

interface LiveRow {
  region: Region
  house_id: number
  min_buyout: number
  quantity: number
  listings: number
}

// The latest scan of every house in every region within 90 days, one row each.
// Bare columns with max(): SQLite returns them from the max(updated_at) row.
// INDEXED BY: see gotchas.md, the planner has no statistics on D1. The IN
// lists name every house so each seek ends at the day clamp (plan.test.ts).
export const TSM_SQL = `SELECT region, realm, faction, max(updated_at) AS updated_at, day, market_value,
    NULLIF(historical, 0) AS historical, NULLIF(recent, 0) AS recent, NULLIF(min_buyout, 0) AS min_buyout
  FROM realm_snapshots INDEXED BY realm_snapshots_item
  WHERE item_id = ?1 AND region IN (SELECT value FROM json_each(?3))
    AND realm IN (SELECT value FROM json_each(?4)) AND faction IN ('alliance', 'horde')
    AND day >= ?2 - 89
  GROUP BY region, realm, faction`

// region-wide: TSM's region file covers every house of the region together
export const REGION_SALES_SQL = `SELECT day, avg_sale_price, sale_rate, sold_per_day, updated_at
  FROM region_snapshots INDEXED BY region_snapshots_item
  WHERE item_id = ?1 AND region = ?2
    AND day >= (SELECT max(day) FROM region_snapshots WHERE region = ?2) - 89
  ORDER BY day DESC LIMIT 1`

// one indexed walk per house down ah_snapshots_house, stopping at the first import
const HOUSE_SNAPSHOTS = `SELECT h.value AS house_id,
    (SELECT snapshot_at FROM ah_snapshots
     WHERE region = ?1 AND house_id = h.value AND status = 'imported'
     ORDER BY id DESC LIMIT 1) AS snapshot_at
  FROM json_each(?2) AS h`

const LIVE_SQL = `SELECT region, house_id, min_buyout, quantity, listings FROM ah_items
  WHERE region IN (SELECT value FROM json_each(?1)) AND item_id = ?2`

// realm_snapshots_scan: the newest scan of the house, any item
const HOUSE_LAST_SQL = `SELECT max(updated_at) AS t FROM realm_snapshots
  WHERE region = ?1 AND realm = ?2 AND faction = ?3`

/** One item in one auction house, plus every house of the region and this house elsewhere. */
export async function getItem(
  db: D1Database,
  { region, ruleset, faction, itemId }: ItemArgs,
  nowMs: number,
): Promise<ItemResult> {
  const today = Math.floor(nowMs / 86_400_000)
  const [item, tsm, sales, snapshots, live, last] = await db.batch<
    Record<string, unknown>
  >([
    db.prepare('SELECT id, name FROM items WHERE id = ?1').bind(itemId),
    db
      .prepare(TSM_SQL)
      .bind(
        itemId,
        today,
        JSON.stringify(REGIONS),
        JSON.stringify([...new Set(AUCTION_HOUSES.map((h) => h.realm))]),
      ),
    db.prepare(REGION_SALES_SQL).bind(itemId, region),
    db
      .prepare(HOUSE_SNAPSHOTS)
      .bind(region, JSON.stringify(AUCTION_HOUSES.map((h) => h.id))),
    db.prepare(LIVE_SQL).bind(JSON.stringify(REGIONS), itemId),
    db.prepare(HOUSE_LAST_SQL).bind(region, ruleset, faction),
  ])

  const scans = tsm.results as unknown as TsmRow[]
  const scanOf = (r: Region, slug: string, f: Faction) =>
    scans.find((s) => s.region === r && s.realm === slug && s.faction === f)
  const listings = live.results as unknown as LiveRow[]
  const listingOf = (r: Region, houseId: number | undefined) =>
    listings.find((l) => l.region === r && l.house_id === houseId)
  const priceOf = (l: LiveRow | undefined) =>
    l && l.quantity > 0 && l.min_buyout > 0 ? l.min_buyout : null
  const snapshotAt = new Map(
    (
      snapshots.results as { house_id: number; snapshot_at: number | null }[]
    ).map((r) => [r.house_id, r.snapshot_at]),
  )

  const houseId = houseIdFor(ruleset, faction)
  const own = scanOf(region, ruleset, faction)
  const ownListing = listingOf(region, houseId)
  const houses = AUCTION_HOUSES.map((h): HousePrice => {
    const l = listingOf(region, h.id)
    return {
      houseId: h.id,
      faction: h.faction,
      realm: h.realm,
      minBuyout: priceOf(l),
      quantity: l?.quantity ?? 0,
      snapshotAt: snapshotAt.get(h.id) ?? null,
      mv: scanOf(region, h.realm, h.faction)?.market_value ?? null,
    }
  })

  const values = REGIONS.map((r) => scanOf(r, ruleset, faction)?.market_value)
  const listed = values.filter((v): v is number => v !== undefined && v > 0)
  const mid = median(listed)
  const regions = REGIONS.map((r, i): RegionCell => {
    const mv = values[i] ?? null
    return {
      region: r,
      mv,
      quantity: listingOf(r, houseId)?.quantity ?? 0,
      index: mv && mid && listed.length >= 2 ? mv / mid - 1 : null,
    }
  })

  const cur = sales.results[0] as Record<string, number> | undefined
  const lastScan = (last.results[0] as { t: number | null } | undefined)?.t
  const row = item.results[0] as { id: number; name: string } | undefined
  return {
    item: row ? { id: row.id, name: row.name } : null,
    tsm: own
      ? {
          mv: own.market_value,
          hist: own.historical,
          recent: own.recent,
          minBuyout: own.min_buyout,
          updatedAt: own.updated_at,
          day: own.day,
        }
      : null,
    live: ownListing
      ? {
          minBuyout: priceOf(ownListing),
          quantity: ownListing.quantity,
          listings: ownListing.listings,
          snapshotAt:
            houseId === undefined ? null : (snapshotAt.get(houseId) ?? null),
        }
      : null,
    houseLastDay: lastScan == null ? null : Math.floor(lastScan / 86_400),
    regionSales: cur
      ? {
          asp: cur.avg_sale_price,
          saleRate: cur.sale_rate,
          spd: cur.sold_per_day,
          updatedAt: cur.updated_at,
          day: cur.day,
        }
      : null,
    houses,
    regions,
  }
}
