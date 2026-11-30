import { describe, expect, it } from 'vitest'
import type { HousePrice, ItemResult, RegionCell } from '#/server/types'
import { itemPageState } from './page-state'

const house = (p: Partial<HousePrice> = {}): HousePrice => ({
  houseId: 110,
  faction: 'alliance',
  realm: 'pvp',
  minBuyout: null,
  quantity: 0,
  snapshotAt: null,
  mv: null,
  ...p,
})

const cell = (p: Partial<RegionCell>): RegionCell => ({
  region: 'eu',
  mv: null,
  quantity: 0,
  index: null,
  ...p,
})

const result = (p: Partial<ItemResult> = {}): ItemResult => ({
  item: { id: 25, name: 'Worn Shortsword' },
  tsm: null,
  live: null,
  houseLastDay: null,
  regionSales: null,
  houses: [house()],
  regions: [cell({ region: 'eu' }), cell({ region: 'us' })],
  ...p,
})

const tsm = {
  mv: 500,
  hist: 400,
  recent: null,
  minBuyout: 450,
  updatedAt: 1,
  day: 1,
}

describe('itemPageState', () => {
  it('is listed with a TSM scan of the house, even with nothing listed live', () => {
    expect(
      itemPageState(
        result({
          tsm,
          live: { minBuyout: null, quantity: 0, listings: 0, snapshotAt: 1 },
        }),
      ),
    ).toBe('listed')
  })

  it('is listed with only a live Blizzard listing', () => {
    expect(
      itemPageState(
        result({
          live: { minBuyout: 2500, quantity: 3, listings: 1, snapshotAt: 1 },
        }),
      ),
    ).toBe('listed')
  })

  it('is not in this house when another house of the region has it', () => {
    expect(
      itemPageState(
        result({ houses: [house(), house({ houseId: 113, mv: 9 })] }),
      ),
    ).toBe('notInHouse')
  })

  it('is not in this house when only the same house in another region has it', () => {
    expect(
      itemPageState(
        result({
          regions: [
            cell({ region: 'eu' }),
            cell({ region: 'us', quantity: 2 }),
          ],
        }),
      ),
    ).toBe('notInHouse')
  })

  it('is not found with no data anywhere or an unknown id', () => {
    expect(itemPageState(result())).toBe('notFound')
    expect(itemPageState(result({ item: null, tsm }))).toBe('notFound')
  })
})
