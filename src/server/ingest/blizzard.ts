import '@tanstack/react-start/server-only'
import { z } from 'zod'
import {
  AH_RULESET,
  AUCTION_HOUSES,
  findHouse,
} from '../../config/auction-houses.ts'
import { REGIONS } from '../../config/regions.ts'
import type { RegionCode } from '../../config/regions.ts'
import { CHUNK } from './ingest.ts'
import type { FetchFn } from './ingest.ts'

export interface BlizzardEnv {
  DB: D1Database
  BLIZZARD_CLIENT_ID?: string
  BLIZZARD_CLIENT_SECRET?: string
}

export interface HouseJob {
  region: RegionCode
  houseId: number
}

export interface HouseResult {
  status: 'imported' | 'unchanged' | 'failed' | 'skipped'
  items: number
  listings: number
  reason: string | null
}

export interface ItemSummary {
  /** lowest buyout per unit in copper, 0 when only bids are listed */
  min: number
  quantity: number
  listings: number
}

const OAUTH_URL = 'https://oauth.battle.net/token'
// same rule as the TSM CSVs: a few odd rows are noise, more means the format changed
const MAX_BAD_SHARE = 0.01
/** lowest unit buyout an item needs to be stored, in copper (1s) */
export const MIN_TRACKED = 100

export const houseJobs = (): HouseJob[] =>
  REGIONS.flatMap((region) =>
    AUCTION_HOUSES.map((h) => ({ region, houseId: h.id })),
  )

const houseUrl = (region: RegionCode, houseId: number, commodities: boolean) =>
  `https://${region}.api.blizzard.com/data/wow/ruleset/${AH_RULESET}/auctions/${houseId}${
    commodities ? '/commodities' : ''
  }?namespace=dynamic-forever-${region}`

const isCount = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0

/**
 * Lowest unit buyout, total quantity and listing count per item. Item
 * listings carry `buyout` for the whole stack, commodities `unit_price`.
 * Checked by hand rather than with zod: a big house has 230k listings, and a
 * parsed copy would double the memory of an invocation capped at 128 MB.
 */
export function summarise(
  auctions: readonly unknown[],
  out = { items: new Map<number, ItemSummary>(), bad: 0 },
) {
  for (const a of auctions) {
    const l = a as {
      item?: { id?: unknown }
      quantity?: unknown
      buyout?: unknown
      unit_price?: unknown
    } | null
    const id = l?.item?.id
    const quantity = l?.quantity
    if (!l || !isCount(id) || !isCount(quantity) || quantity === 0) {
      out.bad++
      continue
    }
    const unit = isCount(l.unit_price)
      ? l.unit_price
      : isCount(l.buyout)
        ? Math.round(l.buyout / quantity)
        : 0
    const s = out.items.get(id)
    if (!s) {
      out.items.set(id, { min: unit, quantity, listings: 1 })
      continue
    }
    if (unit > 0 && (s.min === 0 || unit < s.min)) {
      s.min = unit
    }
    s.quantity += quantity
    s.listings++
  }
  return out
}

// shortcut: one token per isolate, so a cold queue consumer asks for a new
// one; move it to D1 or KV if Blizzard starts limiting the OAuth endpoint
let token: { value: string; expires: number } | null = null

export const resetBlizzardToken = () => {
  token = null
}

async function accessToken(
  env: Required<BlizzardEnv>,
  now: number,
  fetchFn: FetchFn,
) {
  if (token && token.expires > now) {
    return token.value
  }
  const res = await fetchFn(OAUTH_URL, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${btoa(`${env.BLIZZARD_CLIENT_ID}:${env.BLIZZARD_CLIENT_SECRET}`)}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  })
  if (!res.ok) {
    throw new Error(`OAuth HTTP ${res.status}`)
  }
  const body = await res.json<{
    access_token?: unknown
    expires_in?: unknown
  }>()
  if (typeof body.access_token !== 'string' || !isCount(body.expires_in)) {
    throw new Error('OAuth response without a token')
  }
  // renew a minute early
  token = {
    value: body.access_token,
    expires: now + (body.expires_in - 60) * 1000,
  }
  return token.value
}

const LAST_MODIFIED = `SELECT last_modified FROM ah_snapshots
  WHERE region = ?1 AND house_id = ?2 AND status = 'imported'
  ORDER BY id DESC LIMIT 1`

const INSERT_SNAPSHOT = `INSERT INTO ah_snapshots
  (region, house_id, last_modified, snapshot_at, fetched_at, listings, items, status, reason)
  VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`

// rows travel as one JSON parameter, like the TSM ingest (D1 allows 100 bound parameters)
const UPSERT_ITEMS = `INSERT INTO ah_items (region, item_id, house_id, min_buyout, quantity, listings, changed_at)
  SELECT ?1, json_extract(j.value, '$[0]'), ?2, json_extract(j.value, '$[1]'),
    json_extract(j.value, '$[2]'), json_extract(j.value, '$[3]'), ?3
  FROM json_each(?4) AS j WHERE true
  ON CONFLICT (region, item_id, house_id) DO UPDATE SET
    min_buyout = excluded.min_buyout, quantity = excluded.quantity,
    listings = excluded.listings, changed_at = excluded.changed_at
  -- 89% of a big house's items change their quantity every hour (2026-11-30),
  -- which would pass the 50M included D1 row writes a month. So a row is only
  -- rewritten when its price changes, or its quantity moves by a quarter or
  -- reaches or leaves zero; a skipped update costs no row write.
  WHERE ah_items.min_buyout <> excluded.min_buyout
    OR (ah_items.quantity = 0) <> (excluded.quantity = 0)
    OR abs(excluded.quantity - ah_items.quantity) * 4 >= ah_items.quantity`

// an item that left the house keeps its last price with quantity 0
const ZERO_GONE = `UPDATE ah_items SET quantity = 0, listings = 0, changed_at = ?3
  WHERE region = ?1 AND house_id = ?2 AND quantity > 0
    AND item_id NOT IN (SELECT value FROM json_each(?4))`

const INSERT_DAILY = `INSERT OR IGNORE INTO ah_daily (region, item_id, house_id, day, min_buyout, quantity)
  SELECT ?1, json_extract(j.value, '$[0]'), ?2, ?3, json_extract(j.value, '$[1]'), json_extract(j.value, '$[2]')
  FROM json_each(?4) AS j`

/**
 * One house: conditional GET of its item listings (a 304 stores nothing),
 * then its commodities, summarised per item and written in one D1 batch.
 * Never throws for an upstream failure; it logs a failed snapshot instead.
 */
export async function ingestHouse(
  env: BlizzardEnv,
  { region, houseId }: HouseJob,
  now: number,
  fetchFn: FetchFn,
): Promise<HouseResult> {
  const { BLIZZARD_CLIENT_ID, BLIZZARD_CLIENT_SECRET, DB: db } = env
  if (!BLIZZARD_CLIENT_ID || !BLIZZARD_CLIENT_SECRET) {
    return {
      status: 'skipped',
      items: 0,
      listings: 0,
      reason: 'no Blizzard secrets',
    }
  }
  const fetchedAt = Math.floor(now / 1000)
  const fail = async (reason: string, lastModified: string | null = null) => {
    await db
      .prepare(INSERT_SNAPSHOT)
      .bind(
        region,
        houseId,
        lastModified,
        null,
        fetchedAt,
        0,
        0,
        'failed',
        reason,
      )
      .run()
    return { status: 'failed' as const, items: 0, listings: 0, reason }
  }

  let lastModified: string | null
  const summary = { items: new Map<number, ItemSummary>(), bad: 0 }
  let listings = 0
  try {
    const bearer = await accessToken(
      { DB: db, BLIZZARD_CLIENT_ID, BLIZZARD_CLIENT_SECRET },
      now,
      fetchFn,
    )
    const previous = await db
      .prepare(LAST_MODIFIED)
      .bind(region, houseId)
      .first<{ last_modified: string | null }>()
    const headers = new Headers({ Authorization: `Bearer ${bearer}` })
    if (previous?.last_modified) {
      headers.set('If-Modified-Since', previous.last_modified)
    }
    const res = await fetchFn(houseUrl(region, houseId, false), { headers })
    if (res.status === 304) {
      return { status: 'unchanged', items: 0, listings: 0, reason: null }
    }
    if (!res.ok) {
      return await fail(`HTTP ${res.status}`)
    }
    lastModified = res.headers.get('Last-Modified')
    // read one endpoint at a time, so only one big JSON body is alive
    const read = async (r: Response, what: string) => {
      if (!r.ok) {
        return `${what} HTTP ${r.status}`
      }
      const body = await r.json<{ auctions?: unknown } | null>()
      // an empty house (set 3 on 2026-11-30) answers without the key at all
      const auctions = body?.auctions ?? []
      if (typeof body !== 'object' || !Array.isArray(auctions)) {
        return `${what} response without auctions`
      }
      listings += auctions.length
      summarise(auctions, summary)
      return null
    }
    const problem =
      (await read(res, 'items')) ??
      (await read(
        await fetchFn(houseUrl(region, houseId, true), {
          headers: { Authorization: `Bearer ${bearer}` },
        }),
        'commodities',
      ))
    if (problem) {
      return await fail(problem, lastModified)
    }
  } catch (e) {
    return await fail(e instanceof Error ? e.message : String(e))
  }
  if (summary.bad > listings * MAX_BAD_SHARE) {
    return await fail(
      `${summary.bad} of ${listings} listings unreadable`,
      lastModified,
    )
  }

  const snapshotAt = Math.floor(
    (lastModified ? Date.parse(lastModified) : now) / 1000,
  )
  const day = Math.floor(snapshotAt / 86_400)
  // items under 1s (cloth, cheap reagents) are not worth their D1 writes;
  // one under 1s, or listed with bids only, counts as gone from the house
  const entries = [...summary.items].filter(([, s]) => s.min >= MIN_TRACKED)
  const statements: D1PreparedStatement[] = []
  for (let i = 0; i < entries.length; i += CHUNK) {
    const chunk = entries.slice(i, i + CHUNK)
    statements.push(
      db
        .prepare(UPSERT_ITEMS)
        .bind(
          region,
          houseId,
          snapshotAt,
          JSON.stringify(
            chunk.map(([id, s]) => [id, s.min, s.quantity, s.listings]),
          ),
        ),
      db
        .prepare(INSERT_DAILY)
        .bind(
          region,
          houseId,
          day,
          JSON.stringify(chunk.map(([id, s]) => [id, s.min, s.quantity])),
        ),
    )
  }
  statements.push(
    db
      .prepare(ZERO_GONE)
      .bind(
        region,
        houseId,
        snapshotAt,
        JSON.stringify(entries.map(([id]) => id)),
      ),
    // last, so the page version only moves once the rows are in
    db
      .prepare(INSERT_SNAPSHOT)
      .bind(
        region,
        houseId,
        lastModified,
        snapshotAt,
        fetchedAt,
        listings,
        entries.length,
        'imported',
        null,
      ),
  )
  await db.batch(statements)
  return { status: 'imported', items: entries.length, listings, reason: null }
}

export interface HouseQueue {
  sendBatch: (messages: { body: HouseJob }[]) => Promise<unknown>
}

export type AuctionEnv = BlizzardEnv & { AH_QUEUE?: HouseQueue }

/** Cron side: one queue message per house, so each runs in its own invocation. */
export async function enqueueHouses(env: AuctionEnv) {
  if (!env.AH_QUEUE || !env.BLIZZARD_CLIENT_ID || !env.BLIZZARD_CLIENT_SECRET) {
    return 0
  }
  const jobs = houseJobs()
  await env.AH_QUEUE.sendBatch(jobs.map((body) => ({ body })))
  return jobs.length
}

const HouseJobBody = z.object({
  region: z.enum(REGIONS),
  houseId: z
    .number()
    .int()
    .refine((id) => findHouse(id) !== undefined),
})

interface QueuedMessage {
  body: unknown
  ack: () => void
  retry: () => void
}

// wrapped: passing the bare global around can lose its receiver in workerd
const globalFetch: FetchFn = (u, i) => fetch(u, i)

/**
 * Queue side. An upstream failure is logged as a failed snapshot and acked:
 * the next cron run tries again. A thrown error (D1 down) lets the queue retry.
 */
export async function consumeHouses(
  batch: { messages: readonly QueuedMessage[] },
  env: BlizzardEnv,
  fetchFn: FetchFn = globalFetch,
  clock: () => number = Date.now,
) {
  for (const msg of batch.messages) {
    const job = HouseJobBody.safeParse(msg.body)
    if (!job.success) {
      console.error('auction house job dropped:', JSON.stringify(msg.body))
      msg.ack()
      continue
    }
    const r = await ingestHouse(env, job.data, clock(), fetchFn)
    console.log(
      `auction house ${job.data.region}/${job.data.houseId} ${r.status}: ${r.items} items, ${r.listings} listings${r.reason ? `: ${r.reason}` : ''}`,
    )
    msg.ack()
  }
}
