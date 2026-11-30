// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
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

describe('HousePrices', () => {
  it('renders nothing before the first auction house snapshot', () => {
    const { container } = render(<HousePrices region="eu" houses={[]} />)
    expect(container.innerHTML).toBe('')
  })

  it('lists each house by ruleset, Alliance before Horde, with TSM market value', () => {
    render(
      <HousePrices
        region="eu"
        houses={[
          house({}),
          house({
            houseId: 119,
            realm: 'roleplay',
            minBuyout: null,
            quantity: 0,
            mv: null,
          }),
          house({
            houseId: 113,
            faction: 'horde',
            minBuyout: 9_000,
            quantity: 1,
          }),
        ]}
      />,
    )
    const table = screen.getByRole('table', {
      name: 'Lowest buyout and quantity in each auction house',
    })
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual([
      'House',
      'Faction',
      'Market value',
      'Lowest buyout',
      'Quantity',
      'Snapshot',
    ])
    const rows = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((r) => r.textContent)
    expect(rows[0]).toContain('PvP')
    expect(rows[0]).toContain('Alliance')
    expect(rows[0]).toContain('3 silver') // TSM market value
    expect(rows[0]).toContain('2 silver 50 copper')
    expect(rows[1]).toContain('Horde')
    expect(rows[1]).toContain('90s')
    expect(rows[2]).toContain('Roleplay')
    expect(rows[2]).toContain('No listings')
    expect(screen.getByText(/Blizzard/)).toBeTruthy()
  })
})
