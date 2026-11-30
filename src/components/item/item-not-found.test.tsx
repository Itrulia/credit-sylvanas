// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, screen } from '@testing-library/react'
import { renderAtItems } from '#/components/items/test-router'
import type { HousePrice } from '#/server/types'
import { ItemNotFound, NotInHouse } from './item-not-found'

afterEach(cleanup)

const house = (p: Partial<HousePrice>): HousePrice => ({
  houseId: 110,
  faction: 'alliance',
  realm: 'pvp',
  minBuyout: null,
  quantity: 0,
  snapshotAt: null,
  mv: null,
  ...p,
})

describe('NotInHouse', () => {
  it('names the house and links the houses of the region that have the item', async () => {
    renderAtItems(
      <NotInHouse
        region="eu"
        ruleset="pvp"
        faction="alliance"
        item={{ id: 12360, name: 'Arcanite Bar' }}
        regions={[]}
        houses={[
          house({}),
          house({ houseId: 113, faction: 'horde', mv: 500 }),
          house({ houseId: 119, realm: 'roleplay', quantity: 3 }),
          house({ houseId: 111, realm: 'normal' }),
        ]}
      />,
      '/eu/pvp/alliance/items',
    )
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: "Arcanite Bar isn't listed on the EU PvP Alliance auction house.",
      }),
    ).toBeTruthy()
    const links = screen
      .getAllByRole('link')
      .filter((a) => a.getAttribute('href')?.includes('/items/12360'))
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['PvP Horde', '/eu/pvp/horde/items/12360'],
      ['Roleplay Alliance', '/eu/roleplay/alliance/items/12360'],
    ])
  })
})

describe('NotInHouse in no house of the region', () => {
  it('links the same house in the other region that has it', async () => {
    renderAtItems(
      <NotInHouse
        region="eu"
        ruleset="pvp"
        faction="horde"
        item={{ id: 25, name: 'Worn Shortsword' }}
        houses={[house({})]}
        regions={[
          { region: 'eu', mv: null, quantity: 0, index: null },
          { region: 'us', mv: 900, quantity: 0, index: null },
        ]}
      />,
      '/eu/pvp/horde/items',
    )
    const link = await screen.findByRole('link', { name: 'NA' })
    expect(link.getAttribute('href')).toBe('/us/pvp/horde/items/25')
    expect(screen.queryByText(/These EU auction houses/)).toBeNull()
  })
})

describe('ItemNotFound', () => {
  it('says a known item is on no auction house of the region', async () => {
    renderAtItems(
      <ItemNotFound
        region="eu"
        value="25"
        result={{
          item: { id: 25, name: 'Worn Shortsword' },
          tsm: null,
          live: null,
          houseLastDay: null,
          regionSales: null,
          houses: [house({})],
          regions: [],
        }}
      />,
      '/eu/pvp/horde/items',
    )
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: "Worn Shortsword isn't on any EU auction house.",
      }),
    ).toBeTruthy()
  })
})
