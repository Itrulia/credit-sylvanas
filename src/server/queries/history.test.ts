import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { resetTables } from '../test/reset.ts'
import { seedDay, seedRealmScan } from '../test/seed.ts'
import { itemHistory } from './history.ts'

resetTables()
const db = env.DB
const D = 20_000
const NOW = D * 86_400_000 + 12 * 3_600_000
const HOUSE = { region: 'us', ruleset: 'pvp', faction: 'alliance' } as const

const daily = (
  region: string,
  item: number,
  house: number,
  day: number,
  min: number,
  qty: number,
) =>
  db
    .prepare(
      `INSERT INTO ah_daily (region, item_id, house_id, day, min_buyout, quantity) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
    )
    .bind(region, item, house, day, min, qty)
    .run()

describe('itemHistory for one house', () => {
  it('returns the last TSM scan per day for 90 days, never older', async () => {
    const t = D * 86_400
    await seedRealmScan('us', 'pvp', 'alliance', t - 90 * 86_400, [
      { id: 1, mv: 1 },
    ])
    await seedRealmScan('us', 'pvp', 'alliance', t - 89 * 86_400, [
      { id: 1, mv: 10, hist: 9 },
    ])
    await seedRealmScan('us', 'pvp', 'alliance', t + 3_600, [{ id: 1, mv: 5 }])
    await seedRealmScan('us', 'pvp', 'alliance', t + 7_200, [
      { id: 1, mv: 6, hist: 8 },
    ])
    await seedRealmScan('us', 'pvp', 'horde', t, [{ id: 1, mv: 99 }])
    const h = await itemHistory(db, { ...HOUSE, itemId: 1 }, NOW)
    expect(h.points).toEqual([
      { day: D - 89, mv: 10, hist: 9 },
      { day: D, mv: 6, hist: 8 },
    ])
  })

  it("reads the house's Blizzard days, a sold-out day without a price", async () => {
    await daily('us', 1, 110, D - 90, 1, 1)
    await daily('us', 1, 110, D - 1, 200, 4)
    await daily('us', 1, 110, D, 0, 0)
    await daily('us', 1, 113, D, 7, 7) // horde
    await daily('eu', 1, 110, D, 7, 7)
    const h = await itemHistory(db, { ...HOUSE, itemId: 1 }, NOW)
    expect(h.live).toEqual([
      { day: D - 1, minBuyout: 200, quantity: 4 },
      { day: D, minBuyout: null, quantity: 0 },
    ])
  })

  it('keeps region-wide sales and the same house in the other regions', async () => {
    await seedDay('us', D - 90, [{ id: 1, spd: 1 }])
    await seedDay('us', D - 89, [{ id: 1, spd: 2, saleRate: 0.1 }])
    await seedDay('us', D, [{ id: 1, spd: 3, saleRate: 0.3 }])
    const t = D * 86_400
    await seedRealmScan('eu', 'pvp', 'alliance', t - 90 * 86_400, [
      { id: 1, mv: 1 },
    ])
    await seedRealmScan('eu', 'pvp', 'alliance', t, [{ id: 1, mv: 30 }])
    await seedRealmScan('eu', 'pvp', 'horde', t, [{ id: 1, mv: 40 }])
    const h = await itemHistory(db, { ...HOUSE, itemId: 1 }, NOW)
    expect(h.sales).toEqual([
      { day: D - 89, spd: 2, saleRate: 0.1 },
      { day: D, spd: 3, saleRate: 0.3 },
    ])
    expect(h.others).toEqual([{ region: 'eu', points: [{ day: D, mv: 30 }] }])
  })
})
