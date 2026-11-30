// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import type { HouseLive, HouseTsm, RegionSales } from '#/server/types'
import { PriceBlock } from './price-block'

afterEach(cleanup)

const tsm: HouseTsm = {
  mv: 12_000,
  hist: 10_000,
  recent: 11_000,
  minBuyout: 11_500,
  updatedAt: 0,
  day: 0,
}
const live: HouseLive = {
  minBuyout: 11_800,
  quantity: 42,
  listings: 3,
  snapshotAt: 0,
}
const sales: RegionSales = {
  asp: 9_000,
  saleRate: 0.25,
  spd: 4.5,
  updatedAt: 0,
  day: 0,
}
const base = { region: 'us' as const, house: 'NA PvP Alliance' }

describe('PriceBlock', () => {
  it("leads with the house's market value, then its live listing", () => {
    render(<PriceBlock {...base} tsm={tsm} live={live} regionSales={sales} />)
    const text = document.body.textContent
    expect(text.indexOf('1 gold 20 silver')).toBeLessThan(
      text.indexOf('1 gold 18 silver'),
    )
    expect(screen.getByText('42')).toBeTruthy()
  })

  it('labels the sales numbers region-wide', () => {
    render(<PriceBlock {...base} tsm={tsm} live={live} regionSales={sales} />)
    const region = screen.getByRole('region', {
      name: 'Sales, all NA auction houses',
    })
    expect(within(region).getByText('4.5')).toBeTruthy()
    expect(within(region).getByText('25.0%')).toBeTruthy()
    expect(
      within(region).getByText(/every ruleset and faction in NA/),
    ).toBeTruthy()
  })

  it('says so when TSM has not scanned the item in this house', () => {
    render(<PriceBlock {...base} tsm={null} live={live} regionSales={null} />)
    expect(
      screen.getByText('No TradeSkillMaster scan on NA PvP Alliance yet.'),
    ).toBeTruthy()
    expect(screen.getByText('42')).toBeTruthy()
    expect(screen.queryByRole('region', { name: /Sales/ })).toBeNull()
  })

  it('says so once when nothing is listed on the house right now', () => {
    render(<PriceBlock {...base} tsm={tsm} live={null} regionSales={sales} />)
    expect(screen.getAllByText('No listings')).toHaveLength(1)
    expect(screen.getByText('0')).toBeTruthy()
  })

  it('says listings under 1s are not tracked instead of claiming none', () => {
    const cheap = { ...tsm, mv: 9, hist: 9, recent: 9, minBuyout: 9 }
    render(<PriceBlock {...base} tsm={cheap} live={null} regionSales={sales} />)
    expect(screen.queryByText('No listings')).toBeNull()
    expect(screen.getAllByText('Not tracked (under 1s)')).toHaveLength(1)
  })
})
