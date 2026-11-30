import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { resetTables } from '../test/reset.ts'
import { seedDay, seedRealmScan } from '../test/seed.ts'
import { getItem } from './item.ts'

resetTables()
const db = env.DB
const D = 20_000
const NOW = D * 86_400_000 + 12 * 3_600_000
const REALMS = [{ region: 'us', slug: 'r', name: 'R', ruleset: 'pvp' }] as const

describe('getItem', () => {
  it('returns the item, its current snapshot and the cross-region strip', async () => {
    await seedDay('us', D - 1, [{ id: 1, name: 'Arcanite Bar', mv: 100 }])
    await seedDay('us', D, [{ id: 2 }])
    await seedDay('eu', D, [{ id: 1, mv: 300 }])
    const r = await getItem(db, { region: 'us', itemId: 1 }, NOW)
    expect(r.item).toEqual({ id: 1, name: 'Arcanite Bar' })
    expect(r.current).toMatchObject({ mv: 100, day: D - 1 })
    expect(r.lastSeenDay).toBe(D - 1)
    expect(r.regions.map((c) => [c.region, c.mv])).toEqual([
      ['eu', 300],
      ['us', 100],
    ])
    expect(r.regions[1].index).toBeCloseTo(-0.5) // us
    expect(r.realm).toBeNull()
    expect(r.realms).toEqual([])
  })

  it('leaves a region out of the strip when its row is 91 days old', async () => {
    await seedDay('eu', D - 90, [{ id: 1, mv: 1 }])
    await seedDay('us', D, [{ id: 1, mv: 100 }])
    const r = await getItem(db, { region: 'us', itemId: 1 }, NOW)
    expect(r.regions.map((c) => [c.region, c.mv])).toEqual([
      ['eu', null],
      ['us', 100],
    ])
    expect(r.regions[0].index).toBeNull()
  })

  it('has no current snapshot when the region last listed it more than 90 days ago', async () => {
    await seedDay('us', D - 90, [{ id: 1 }])
    await seedDay('us', D, [{ id: 2 }])
    const r = await getItem(db, { region: 'us', itemId: 1 }, NOW)
    expect(r.item).not.toBeNull()
    expect(r.current).toBeNull()
    expect(
      (await getItem(db, { region: 'us', itemId: 3 }, NOW)).item,
    ).toBeNull()
  })

  it('reads realm prices for configured realms only, and the selected one', async () => {
    await seedDay('us', D, [{ id: 1 }])
    await seedRealmScan('us', 'r', 'horde', NOW / 1000 - 91 * 86_400, [
      { id: 1, mv: 1 },
    ])
    await seedRealmScan('us', 'r', 'horde', NOW / 1000 - 3_600, [
      { id: 1, mv: 7, minBuyout: 0, hist: 0 },
    ])
    const r = await getItem(
      db,
      { region: 'us', itemId: 1, realm: 'r', faction: 'horde' },
      NOW,
      REALMS,
    )
    expect(r.realms).toHaveLength(1)
    expect(r.realm).toMatchObject({
      realm: 'r',
      faction: 'horde',
      mv: 7,
      minBuyout: 0,
      historical: null,
    })
  })
})

describe('getItem auction houses', () => {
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
        `INSERT INTO ah_items (region, item_id, house_id, min_buyout, quantity, listings, changed_at) VALUES (?1, ?2, ?3, ?4, ?5, 1, 0)`,
      )
      .bind(region, item, house, min, qty)
      .run()

  it('lists every configured house, listed or not, Alliance first', async () => {
    await seedDay('us', D, [{ id: 1 }])
    await snapshot('us', 110, 1000)
    await snapshot('us', 110, 2000)
    await snapshot('us', 110, 3000, 'failed')
    await snapshot('us', 113, 1500)
    await listing('us', 1, 110, 250, 7)
    await listing('us', 1, 113, 300, 0) // sold out
    await listing('eu', 1, 111, 1, 1) // other region
    await listing('us', 1, 116, 1, 1) // Blackwater, not configured
    const r = await getItem(db, { region: 'us', itemId: 1 }, NOW)
    expect(r.houses).toHaveLength(8)
    expect(r.houses[0]).toEqual({
      houseId: 110,
      faction: 'alliance',
      realm: 'pvp',
      minBuyout: 250,
      quantity: 7,
      snapshotAt: 2000,
      mv: null,
    })
    expect(r.houses[1]).toMatchObject({
      houseId: 111,
      minBuyout: null,
      quantity: 0,
      snapshotAt: null,
    })
    expect(r.houses[4]).toMatchObject({
      houseId: 113,
      faction: 'horde',
      realm: 'pvp',
      minBuyout: null,
      quantity: 0,
      snapshotAt: 1500,
    })
  })

  it("adds TSM's market value for the house's ruleset and faction", async () => {
    await seedDay('us', D, [{ id: 1 }])
    await snapshot('us', 110, 1000)
    await seedRealmScan('us', 'pvp', 'alliance', NOW / 1000 - 3600, [
      { id: 1, mv: 420, minBuyout: 400 },
    ])
    await seedRealmScan('us', 'pvp', 'horde', NOW / 1000 - 3600, [
      { id: 1, mv: 999 },
    ])
    const realms = [
      { region: 'us', slug: 'pvp', name: 'PvP', ruleset: 'pvp' },
    ] as const
    const r = await getItem(db, { region: 'us', itemId: 1 }, NOW, realms)
    expect(r.houses.find((h) => h.houseId === 110)?.mv).toBe(420)
    expect(r.houses.find((h) => h.houseId === 113)?.mv).toBe(999)
    expect(r.houses.find((h) => h.houseId === 111)?.mv).toBeNull()
  })

  it('returns no houses while the region has no auction snapshot', async () => {
    await seedDay('us', D, [{ id: 1 }])
    await snapshot('eu', 110, 1000)
    const r = await getItem(db, { region: 'us', itemId: 1 }, NOW)
    expect(r.houses).toEqual([])
  })
})
