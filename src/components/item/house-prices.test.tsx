// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, screen, within } from '@testing-library/react'
import { renderAtItems } from '#/components/items/test-router'
import type { HousePrice } from '#/server/types'
import { HousePrices } from './house-prices'

afterEach(cleanup)

const house = (p: Partial<HousePrice>): HousePrice => ({
  houseId: 110,
  faction: 'alliance',
  realm: 'pvp',
  minBuyout: 250,
  quantity: 7,
  snapshotAt: Date.UTC(2026, 10, 30, 20, 23) / 1000,
  mv: 300,
  ...p,
})

const houses = [
  house({}),
  house({
    houseId: 119,
    realm: 'roleplay',
    minBuyout: null,
    quantity: 0,
    mv: null,
    snapshotAt: null,
  }),
  house({ houseId: 113, faction: 'horde', minBuyout: 9_000, quantity: 1 }),
  house({
    houseId: 123,
    realm: 'roleplay-pvp',
    minBuyout: null,
    quantity: 0,
    mv: 9,
  }),
]

describe('HousePrices', () => {
  it('renders nothing before the first auction house snapshot', () => {
    renderAtItems(
      <HousePrices
        region="eu"
        ruleset="pvp"
        faction="horde"
        itemId={12360}
        houses={[]}
      />,
      '/eu/pvp/horde/items',
    )
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('lists each house by ruleset, Alliance before Horde, with TSM market value', async () => {
    renderAtItems(
      <HousePrices
        region="eu"
        ruleset="pvp"
        faction="horde"
        itemId={12360}
        houses={houses}
      />,
      '/eu/pvp/horde/items',
    )
    const table = await screen.findByRole('table', {
      name: 'Lowest buyout and quantity in each auction house',
    })
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual([
      'House',
      'Market value',
      'Lowest buyout',
      'Quantity',
      'Snapshot',
    ])
    const rows = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((r) => r.textContent)
    expect(rows[0]).toContain('PvP Alliance')
    expect(rows[0]).toContain('3 silver') // TSM market value
    expect(rows[0]).toContain('2 silver 50 copper')
    expect(rows[1]).toContain('PvP Horde')
    expect(rows[1]).toContain('90s')
    expect(rows[2]).toContain('Roleplay Alliance')
    expect(rows[2]).toContain('No listings')
    // a TSM value under 1s: Blizzard listings that cheap are not stored
    const cheap = rows.find(
      (r) => r.includes('PvP Alliance') && r.includes('9 copper'),
    )
    expect(cheap).toContain('Not tracked (under 1s)')
    expect(cheap).not.toContain('No listings')
    expect(screen.getByText(/Blizzard/)).toBeTruthy()
  })

  it("marks the current house and links every row to that house's item page", async () => {
    renderAtItems(
      <HousePrices
        region="eu"
        ruleset="pvp"
        faction="horde"
        itemId={12360}
        houses={houses}
      />,
      '/eu/pvp/horde/items',
    )
    const current = await screen.findByRole('link', { name: 'PvP Horde' })
    expect(current.getAttribute('aria-current')).toBe('page')
    expect(current.getAttribute('href')).toBe('/eu/pvp/horde/items/12360')
    expect(
      within(current.closest('tr')!).getByText('(this house)'),
    ).toBeTruthy()
    const other = screen.getByRole('link', { name: 'Roleplay Alliance' })
    expect(other.getAttribute('aria-current')).toBeNull()
    expect(other.getAttribute('href')).toBe('/eu/roleplay/alliance/items/12360')
  })
})
