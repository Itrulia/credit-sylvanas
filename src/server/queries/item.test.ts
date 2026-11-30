import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { resetTables } from '../test/reset.ts'
import { seedDay, seedRealmScan } from '../test/seed.ts'
import { getItem } from './item.ts'

resetTables()
const db = env.DB
const D = 20_000
const NOW = D * 86_400_000 + 12 * 3_600_000
const T = NOW / 1000
const HOUSE = { region: 'us', ruleset: 'pvp', faction: 'alliance' } as const

const snapshot = (
  region: string,
  house: number,
  at: number,
  status = 'imported',
) =>
  db
    .prepare(
      `INSERT INTO ah_snapshots (region, house_id, snapshot_at, fetched_at, status) VALUES (?1, ?2, ?3, ?3, ?4)`,
    )
    .bind(region, house, at, status)
    .run()
const listing = (
  region: string,
  item: number,
  house: number,
  min: number,
  qty: number,
) =>
  db
    .prepare(
      `INSERT INTO ah_items (region, item_id, house_id, min_buyout, quantity, listings, changed_at) VALUES (?1, ?2, ?3, ?4, ?5, 2, 0)`,
    )
    .bind(region, item, house, min, qty)
    .run()

describe('getItem for one house', () => {
  it("returns the house's latest TSM scan, live listing and region-wide sales apart", async () => {
    await seedDay('us', D - 1, [
      { id: 1, name: 'Arcanite Bar', spd: 4.5, asp: 900, saleRate: 0.2 },
    ])
    await seedRealmScan('us', 'pvp', 'alliance', T - 2 * 86_400, [
      { id: 1, mv: 100 },
    ])
    await seedRealmScan('us', 'pvp', 'alliance', T - 3600, [
      { id: 1, mv: 120, hist: 110, recent: 130, minBuyout: 115 },
    ])
    await seedRealmScan('us', 'pvp', 'horde', T - 60, [{ id: 1, mv: 999 }])
    await snapshot('us', 110, 5000)
    await listing('us', 1, 110, 118, 7)
    const r = await getItem(db, { ...HOUSE, itemId: 1 }, NOW)
    expect(r.item).toEqual({ id: 1, name: 'Arcanite Bar' })
    expect(r.tsm).toEqual({
      mv: 120,
      hist: 110,
      recent: 130,
      minBuyout: 115,
      updatedAt: T - 3600,
      day: D,
    })
    expect(r.live).toEqual({
      minBuyout: 118,
      quantity: 7,
      listings: 2,
      snapshotAt: 5000,
    })
    expect(r.regionSales).toMatchObject({
      asp: 900,
      saleRate: 0.2,
      spd: 4.5,
      day: D - 1,
    })
    expect(r.houseLastDay).toBe(D)
  })

  it('keeps TSM and Blizzard apart when the house has only one of them', async () => {
    await seedDay('us', D, [{ id: 1 }])
    await snapshot('us', 110, 5000)
    await listing('us', 1, 110, 50, 3)
    const live = await getItem(db, { ...HOUSE, itemId: 1 }, NOW)
    expect(live.tsm).toBeNull()
    expect(live.live).toMatchObject({ minBuyout: 50, quantity: 3 })

    await seedRealmScan('us', 'pvp', 'horde', T - 60, [{ id: 1, mv: 5 }])
    const tsm = await getItem(
      db,
      { ...HOUSE, faction: 'horde', itemId: 1 },
      NOW,
    )
    expect(tsm.tsm).toMatchObject({ mv: 5 })
    expect(tsm.live).toBeNull()
  })

  it('ignores a scan older than 90 days and reports a sold-out listing without a price', async () => {
    await seedDay('us', D, [{ id: 1 }])
    await seedRealmScan('us', 'pvp', 'alliance', T - 91 * 86_400, [
      { id: 1, mv: 1 },
    ])
    await listing('us', 1, 110, 300, 0)
    const r = await getItem(db, { ...HOUSE, itemId: 1 }, NOW)
    expect(r.tsm).toBeNull()
    expect(r.live).toMatchObject({ minBuyout: null, quantity: 0 })
    expect((await getItem(db, { ...HOUSE, itemId: 3 }, NOW)).item).toBeNull()
  })

  it('lists every house of the region with TSM value and live listing', async () => {
    await seedDay('us', D, [{ id: 1 }])
    await snapshot('us', 110, 1000)
    await snapshot('us', 110, 2000)
    await snapshot('us', 110, 3000, 'failed')
    await snapshot('us', 113, 1500)
    await listing('us', 1, 110, 250, 7)
    await listing('us', 1, 113, 300, 0) // sold out
    await listing('eu', 1, 111, 1, 1) // other region
    await listing('us', 1, 116, 1, 1) // Blackwater, not configured
    await seedRealmScan('us', 'pvp', 'alliance', T - 3600, [{ id: 1, mv: 420 }])
    await seedRealmScan('us', 'roleplay', 'horde', T - 3600, [{ id: 1, mv: 7 }])
    const r = await getItem(db, { ...HOUSE, itemId: 1 }, NOW)
    expect(r.houses).toHaveLength(8)
    expect(r.houses[0]).toEqual({
      houseId: 110,
      faction: 'alliance',
      realm: 'pvp',
      minBuyout: 250,
      quantity: 7,
      snapshotAt: 2000,
      mv: 420,
    })
    expect(r.houses[1]).toMatchObject({
      houseId: 111,
      minBuyout: null,
      quantity: 0,
      snapshotAt: null,
      mv: null,
    })
    expect(r.houses.find((h) => h.houseId === 113)).toMatchObject({
      faction: 'horde',
      minBuyout: null,
      quantity: 0,
      snapshotAt: 1500,
    })
    expect(r.houses.find((h) => h.houseId === 120)?.mv).toBe(7)
  })

  it('puts the same house in every region, with an index against their median', async () => {
    await seedDay('us', D, [{ id: 1 }])
    await seedRealmScan('us', 'pvp', 'alliance', T - 60, [{ id: 1, mv: 100 }])
    await seedRealmScan('eu', 'pvp', 'alliance', T - 60, [{ id: 1, mv: 300 }])
    await seedRealmScan('eu', 'pvp', 'horde', T - 60, [{ id: 1, mv: 1 }])
    await listing('eu', 1, 110, 5, 2)
    const r = await getItem(db, { ...HOUSE, itemId: 1 }, NOW)
    expect(r.regions.map((c) => [c.region, c.mv, c.quantity])).toEqual([
      ['eu', 300, 2],
      ['us', 100, 0],
    ])
    expect(r.regions[1].index).toBeCloseTo(-0.5)
  })
})
