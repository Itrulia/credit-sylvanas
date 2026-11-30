import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resetTables } from '../test/reset.ts'
import { AH_CRON, runScheduled } from './jobs.ts'
import {
  consumeHouses,
  houseJobs,
  ingestHouse,
  resetBlizzardToken,
  summarise,
} from './blizzard.ts'

resetTables()
beforeEach(resetBlizzardToken)

const db = env.DB
const secrets = { BLIZZARD_CLIENT_ID: 'id', BLIZZARD_CLIENT_SECRET: 'secret' }
const benv = { DB: db, ...secrets }
const NOW = Date.UTC(2026, 10, 30, 21, 0)
const LM1 = 'Mon, 30 Nov 2026 20:23:35 GMT'
const LM2 = 'Mon, 30 Nov 2026 21:23:35 GMT'
const LM3 = 'Tue, 01 Dec 2026 00:23:35 GMT'
const unix = (lm: string) => Date.parse(lm) / 1000

type Listing = Record<string, unknown>
interface House {
  lastModified: string
  items: Listing[]
  commodities: Listing[]
  status?: number
}

/** Stub for the OAuth endpoint and one EU house (110), keyed by snapshot. */
function blizzard(house: () => House) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    if (url === 'https://oauth.battle.net/token') {
      return Response.json({ access_token: 'tok', expires_in: 86399 })
    }
    const h = house()
    if (h.status) {
      return new Response('boom', { status: h.status })
    }
    const sent = new Headers(init?.headers).get('If-Modified-Since')
    if (sent === h.lastModified) {
      return new Response(null, { status: 304 })
    }
    const commodities = url.includes('/commodities?')
    return Response.json(
      { auctions: commodities ? h.commodities : h.items },
      { headers: { 'Last-Modified': h.lastModified } },
    )
  })
}

const item = (id: number, buyout: number | undefined, quantity = 1) => ({
  id: id * 10,
  item: { id },
  ...(buyout === undefined ? {} : { buyout }),
  quantity,
  time_left: 'LONG',
})
const commodity = (id: number, unit: number, quantity: number) => ({
  id: id * 10,
  item: { id },
  unit_price: unit,
  quantity,
  time_left: 'LONG',
})

const rows = () =>
  db
    .prepare(
      'SELECT item_id, min_buyout, quantity, listings, changed_at FROM ah_items ORDER BY item_id',
    )
    .all()
    .then((r) => r.results)
const daily = () =>
  db
    .prepare(
      'SELECT item_id, day, min_buyout, quantity FROM ah_daily ORDER BY item_id, day',
    )
    .all()
    .then((r) => r.results)
const snapshots = () =>
  db
    .prepare(
      'SELECT house_id, last_modified, snapshot_at, listings, items, status, reason FROM ah_snapshots ORDER BY id',
    )
    .all()
    .then((r) => r.results)

const job = { region: 'eu' as const, houseId: 110 }

describe('summarise', () => {
  it('keeps the lowest unit buyout, total quantity and listing count per item', () => {
    const out = summarise([
      item(1, 300, 3), // 100 each
      item(1, 150, 1),
      item(1, undefined, 5), // bid only: counted, never the lowest buyout
      commodity(2, 40, 20),
      commodity(2, 35, 1),
    ])
    expect(out.items.get(1)).toEqual({ min: 100, quantity: 9, listings: 3 })
    expect(out.items.get(2)).toEqual({ min: 35, quantity: 21, listings: 2 })
    expect(out.bad).toBe(0)
  })

  it('counts listings it cannot read', () => {
    const out = summarise([item(1, 100), { item: {} }, 'x', null])
    expect(out.items.size).toBe(1)
    expect(out.bad).toBe(3)
  })

  it('records 0 when an item only has bid listings', () => {
    expect(summarise([item(3, undefined, 2)]).items.get(3)).toEqual({
      min: 0,
      quantity: 2,
      listings: 1,
    })
  })
})

describe('houseJobs', () => {
  it('queues the active Alliance and Horde houses of each region', () => {
    const jobs = houseJobs()
    expect(jobs).toHaveLength(16)
    expect(jobs).toContainEqual({ region: 'us', houseId: 124 })
    expect(jobs.some((j) => j.houseId === 116)).toBe(false)
  })
})

describe('ingestHouse', () => {
  let house: House
  const fetchFn = blizzard(() => house)
  beforeEach(() => {
    fetchFn.mockClear()
    house = {
      lastModified: LM1,
      items: [item(1, 200), item(1, 120), item(2, 500)],
      commodities: [commodity(3, 700, 40)],
    }
  })

  it('imports a new snapshot: latest rows, daily rows and provenance', async () => {
    const result = await ingestHouse(benv, job, NOW, fetchFn)
    expect(result).toMatchObject({ status: 'imported', items: 3, listings: 4 })

    const urls = fetchFn.mock.calls.map((c) => c[0])
    expect(urls).toEqual([
      'https://oauth.battle.net/token',
      'https://eu.api.blizzard.com/data/wow/ruleset/1/auctions/110?namespace=dynamic-forever-eu',
      'https://eu.api.blizzard.com/data/wow/ruleset/1/auctions/110/commodities?namespace=dynamic-forever-eu',
    ])
    expect(
      new Headers(fetchFn.mock.calls[1][1]?.headers).get('Authorization'),
    ).toBe('Bearer tok')
    expect(
      new Headers(fetchFn.mock.calls[1][1]?.headers).get('If-Modified-Since'),
    ).toBeNull()

    expect(await rows()).toEqual([
      {
        item_id: 1,
        min_buyout: 120,
        quantity: 2,
        listings: 2,
        changed_at: unix(LM1),
      },
      {
        item_id: 2,
        min_buyout: 500,
        quantity: 1,
        listings: 1,
        changed_at: unix(LM1),
      },
      {
        item_id: 3,
        min_buyout: 700,
        quantity: 40,
        listings: 1,
        changed_at: unix(LM1),
      },
    ])
    const day = Math.floor(unix(LM1) / 86_400)
    expect(await daily()).toEqual([
      { item_id: 1, day, min_buyout: 120, quantity: 2 },
      { item_id: 2, day, min_buyout: 500, quantity: 1 },
      { item_id: 3, day, min_buyout: 700, quantity: 40 },
    ])
    expect(await snapshots()).toEqual([
      {
        house_id: 110,
        last_modified: LM1,
        snapshot_at: unix(LM1),
        listings: 4,
        items: 3,
        status: 'imported',
        reason: null,
      },
    ])
  })

  it('sends If-Modified-Since and stores nothing for an unchanged house', async () => {
    await ingestHouse(benv, job, NOW, fetchFn)
    fetchFn.mockClear()
    const result = await ingestHouse(benv, job, NOW + 300_000, fetchFn)
    expect(result.status).toBe('unchanged')
    // the token is reused, and a 304 skips the commodities request
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(
      new Headers(fetchFn.mock.calls[0][1]?.headers).get('If-Modified-Since'),
    ).toBe(LM1)
    expect(await snapshots()).toHaveLength(1)
  })

  it('rewrites only changed items and zeroes items that left the house', async () => {
    await ingestHouse(benv, job, NOW, fetchFn)
    house = {
      lastModified: LM2,
      items: [item(1, 120), item(1, 200)], // item 1 unchanged, item 2 sold out
      commodities: [commodity(3, 600, 40)], // cheaper
    }
    await ingestHouse(benv, job, NOW + 3_600_000, fetchFn)
    expect(await rows()).toEqual([
      {
        item_id: 1,
        min_buyout: 120,
        quantity: 2,
        listings: 2,
        changed_at: unix(LM1),
      },
      {
        item_id: 2,
        min_buyout: 500,
        quantity: 0,
        listings: 0,
        changed_at: unix(LM2),
      },
      {
        item_id: 3,
        min_buyout: 600,
        quantity: 40,
        listings: 1,
        changed_at: unix(LM2),
      },
    ])
    // same UTC day: the first snapshot of the day stays
    expect((await daily()).map((d) => d.min_buyout)).toEqual([120, 500, 700])
  })

  it('keeps a row when only the quantity moves by less than a quarter', async () => {
    await ingestHouse(benv, job, NOW, fetchFn) // item 3: 40 at 7s
    const at = (q: number, lm: string) => {
      house = {
        ...house,
        lastModified: lm,
        commodities: [commodity(3, 700, q)],
      }
      return ingestHouse(benv, job, NOW + 3_600_000, fetchFn)
    }
    const item3 = async () => (await rows()).find((r) => r.item_id === 3)
    await at(49, LM2) // +22.5%: not rewritten, saves a D1 row write
    expect(await item3()).toMatchObject({ quantity: 40, changed_at: unix(LM1) })
    await at(50, LM3) // +25%
    expect(await item3()).toMatchObject({ quantity: 50, changed_at: unix(LM3) })
  })

  it('stores nothing for items whose cheapest buyout is under 1s', async () => {
    house = {
      ...house,
      items: [
        item(1, 99),
        item(2, 100),
        item(4, undefined, 3),
        item(5, 50),
        item(5, 5_000),
      ],
      commodities: [],
    }
    const result = await ingestHouse(benv, job, NOW, fetchFn)
    // item 2 at exactly 1s stays; bids only and a 50c listing do not
    expect((await rows()).map((r) => r.item_id)).toEqual([2])
    expect((await daily()).map((r) => r.item_id)).toEqual([2])
    expect(result).toMatchObject({ status: 'imported', items: 1, listings: 5 })
  })

  it('adds a daily row with the first snapshot of the next day', async () => {
    await ingestHouse(benv, job, NOW, fetchFn)
    house = { ...house, lastModified: LM3, commodities: [commodity(3, 900, 5)] }
    await ingestHouse(benv, job, NOW + 4 * 3_600_000, fetchFn)
    const item3 = (await daily()).filter((d) => d.item_id === 3)
    expect(item3.map((d) => [d.min_buyout, d.quantity])).toEqual([
      [700, 40],
      [900, 5],
    ])
  })

  it('logs a failed snapshot and keeps the last good data on an HTTP error', async () => {
    await ingestHouse(benv, job, NOW, fetchFn)
    house = { ...house, lastModified: LM2, status: 503 }
    const result = await ingestHouse(benv, job, NOW + 3_600_000, fetchFn)
    expect(result).toMatchObject({ status: 'failed', reason: 'HTTP 503' })
    expect((await snapshots()).map((s) => s.status)).toEqual([
      'imported',
      'failed',
    ])
    expect(await rows()).toHaveLength(3)
  })

  it('fails a snapshot with too many unreadable listings', async () => {
    house = { ...house, items: [item(1, 100), { nope: 1 }] }
    const result = await ingestHouse(benv, job, NOW, fetchFn)
    expect(result).toMatchObject({ status: 'failed' })
    expect(result.reason).toMatch(/unreadable/)
    expect(await rows()).toEqual([])
  })

  it('imports an empty house, which answers without an auctions key', async () => {
    await ingestHouse(benv, job, NOW, fetchFn)
    const empty = vi.fn(async (url: string) =>
      url === 'https://oauth.battle.net/token'
        ? Response.json({ access_token: 'tok', expires_in: 86399 })
        : Response.json({ _links: {} }, { headers: { 'Last-Modified': LM2 } }),
    )
    const result = await ingestHouse(benv, job, NOW + 3_600_000, empty)
    expect(result).toMatchObject({ status: 'imported', items: 0, listings: 0 })
    expect((await rows()).map((r) => r.quantity)).toEqual([0, 0, 0])
  })

  it('does nothing without the Blizzard secrets', async () => {
    const result = await ingestHouse({ DB: db }, job, NOW, fetchFn)
    expect(result.status).toBe('skipped')
    expect(fetchFn).not.toHaveBeenCalled()
  })
})

describe('the auction house cron and queue', () => {
  const queue = () => ({ sendBatch: vi.fn(async () => {}) })
  const archive = env.ARCHIVE

  it('queues one message per house every five minutes', async () => {
    const q = queue()
    await runScheduled(
      { cron: AH_CRON, scheduledTime: NOW },
      { DB: db, ARCHIVE: archive, AH_QUEUE: q, ...secrets },
    )
    const [[messages]] = q.sendBatch.mock.calls as unknown as [
      [{ body: unknown }[]],
    ]
    expect(messages).toHaveLength(16)
    expect(messages[0]).toEqual({ body: { region: 'eu', houseId: 110 } })
  })

  it('queues nothing while the Blizzard secrets are unset', async () => {
    const q = queue()
    await runScheduled(
      { cron: AH_CRON, scheduledTime: NOW },
      { DB: db, ARCHIVE: archive, AH_QUEUE: q },
    )
    expect(q.sendBatch).not.toHaveBeenCalled()
  })

  it('ingests and acks each queued house', async () => {
    const fetchFn = blizzard(() => ({
      lastModified: LM1,
      items: [item(1, 100)],
      commodities: [],
    }))
    const ack = vi.fn()
    const retry = vi.fn()
    await consumeHouses(
      { messages: [{ body: job, ack, retry }] },
      benv,
      fetchFn,
      () => NOW,
    )
    expect(ack).toHaveBeenCalledOnce()
    expect(retry).not.toHaveBeenCalled()
    expect(await rows()).toHaveLength(1)
  })

  it('drops a message that is not a house job', async () => {
    const ack = vi.fn()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await consumeHouses(
      {
        messages: [{ body: { region: 'xx', houseId: 1 }, ack, retry: vi.fn() }],
      },
      benv,
      vi.fn(),
      () => NOW,
    )
    expect(ack).toHaveBeenCalledOnce()
    error.mockRestore()
  })
})
