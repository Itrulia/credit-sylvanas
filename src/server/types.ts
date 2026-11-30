// Row types returned by server fns (DESIGN §11, item types per house since §12 WP-H2).
import type { Faction, Region } from '#/lib/search'

export type ImportKind = 'region' | 'realm'
export type ImportStatus = 'imported' | 'skipped' | 'failed'

export interface RegionStatus {
  hasData: boolean
  /** TSM scan time of the newest imported region file, unix s */
  updatedAt: number | null
  /** when we fetched it, unix s */
  fetchedAt: number | null
  firstDay: number | null
  lastDay: number | null
  /** distinct scan days in the last 90 days */
  days: number
  /** every region with at least one imported region file, for the 503 page */
  regionsWithData: Region[]
}

export interface ImportLogRow {
  fetchedAt: number
  updatedAt: number | null
  region: Region
  kind: ImportKind
  realm: string | null
  rows: number
  status: ImportStatus
  reason: string | null
  /** first 12 hex chars of the SHA-256 */
  sha: string | null
}

export interface HotRow {
  id: number
  name: string
  mv: number
  hist: number
  asp: number
  saleRate: number
  spd: number
  goldVolume: number
  vsHist: number | null
  d1: number | null
}

export interface MoverRow {
  id: number
  name: string
  mv: number
  hist: number
  spd: number
  /** the ratio being ranked */
  change: number
  /** compared values: copper for price, units/day for sales */
  from: number
  to: number
}

export interface MoversResult {
  rows: MoverRow[]
  available: { d1: boolean; d7: boolean; d7From: number | null }
}

export interface RisingResult {
  rows: RisingRow[]
  /** region days with snapshots in the 30 days before the latest */
  days: number
}

export interface RisingRow {
  id: number
  name: string
  mv: number
  /** market value change against about 7 days earlier */
  change: number
  spd: number
  /** the item's average sold/day over the previous 30 days */
  avgSpd: number
  /** spd / avgSpd */
  lift: number
}

export interface SearchRow {
  id: number
  name: string
  mv: number | null
  spd: number | null
}

export interface ListRow {
  id: number
  name: string
  mv: number
  hist: number
  vsHist: number | null
  asp: number
  saleRate: number
  spd: number
  realmMv?: number | null
  minBuyout?: number | null
}

export interface ListResult {
  rows: ListRow[]
  total: number
}

/** The same house (ruleset and faction) in one region. */
export interface RegionCell {
  region: Region
  /** TSM market value from the latest scan in the last 90 days */
  mv: number | null
  /** live Blizzard quantity, 0 when nothing is listed */
  quantity: number
  /** mv / median(mv of regions with mv > 0) - 1 */
  index: number | null
}

/** This house's latest TSM ruleset scan of the item. 0 in the file is null here. */
export interface HouseTsm {
  mv: number
  hist: number | null
  recent: number | null
  minBuyout: number | null
  updatedAt: number
  day: number
}

/** This house's live Blizzard listing summary. */
export interface HouseLive {
  /** lowest buyout per unit; null when nothing is listed with a buyout */
  minBuyout: number | null
  quantity: number
  listings: number
  /** the house's latest snapshot, unix s */
  snapshotAt: number | null
}

/** Region-wide sales from TSM's region file: every house of the region together. */
export interface RegionSales {
  asp: number
  saleRate: number
  spd: number
  updatedAt: number
  day: number
}

/** One Blizzard auction house's listings of an item, from the latest snapshot. */
export interface HousePrice {
  houseId: number
  faction: Faction
  /** ruleset slug of the house, see src/config/realms.ts */
  realm: string
  /** lowest buyout per unit; null when nothing is listed with a buyout */
  minBuyout: number | null
  quantity: number
  /** the house's latest snapshot, unix s; null before its first one */
  snapshotAt: number | null
  /** TSM market value for the same ruleset and faction, null without a scan */
  mv: number | null
}

export interface ItemResult {
  item: { id: number; name: string } | null
  /** this house: TSM's latest scan in the last 90 days */
  tsm: HouseTsm | null
  /** this house: Blizzard's live listing; null when it never listed the item */
  live: HouseLive | null
  /** UTC day of this house's newest TSM scan of any item */
  houseLastDay: number | null
  /** region-wide, never per house */
  regionSales: RegionSales | null
  /** every auction house of the region */
  houses: HousePrice[]
  /** this house in every region */
  regions: RegionCell[]
}

/** This house, TSM: the last scan of one UTC day. */
export interface HistoryPoint {
  day: number
  mv: number
  hist: number | null
}

/** This house, Blizzard: the first snapshot of one UTC day. */
export interface LivePoint {
  day: number
  minBuyout: number | null
  quantity: number
}

export interface ItemHistory {
  points: HistoryPoint[]
  live: LivePoint[]
  /** region-wide sales, every house of the region together */
  sales: { day: number; spd: number; saleRate: number }[]
  /** the same house in the other regions */
  others: { region: Region; points: { day: number; mv: number }[] }[]
}

export interface HeatCell {
  mv: number
  hist: number
  index: number | null
}

export interface HeatRow extends HotRow {
  cells: Record<Region, HeatCell | null>
  spread: number | null
}

export interface HeatmapResult {
  rows: HeatRow[]
  regionsWithData: Region[]
}

export type DailyChange =
  | { available: false; days: number; from: number | null }
  | {
      available: true
      cols: number[]
      rows: { id: number; name: string; d1: (number | null)[] }[]
    }
