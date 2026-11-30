// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, screen, within } from '@testing-library/react'
import { renderAtItems } from '#/components/items/test-router'
import type { RegionCell } from '#/server/types'
import { RegionStrip } from './region-strip'

afterEach(cleanup)

const cell = (p: Partial<RegionCell>): RegionCell => ({
  region: 'eu',
  mv: null,
  quantity: 0,
  index: null,
  ...p,
})

const strip = (regions: RegionCell[]) =>
  renderAtItems(
    <RegionStrip itemId={25} region="eu" house="PvP Horde" regions={regions} />,
    '/eu/pvp/horde/items',
  )

const row = async (name: string) =>
  (await screen.findByRole('rowheader', { name })).closest('tr')!

describe('RegionStrip', () => {
  it('shows live listings when the house has no TSM value yet', async () => {
    strip([cell({ quantity: 3 }), cell({ region: 'us', mv: 900 })])
    const eu = await row('EU')
    expect(within(eu).getByText('3 listed')).toBeTruthy()
    expect(within(eu).queryByText(/Not listed/)).toBeNull()
  })

  it('gives the missing index its real reason', async () => {
    strip([cell({ mv: 900 }), cell({ region: 'us' })])
    const eu = await row('EU')
    expect(within(eu).getByText('No other region to compare')).toBeTruthy()
    expect(within(eu).queryByText('Not enough history yet')).toBeNull()
  })

  it('links only the regions that have the item', async () => {
    strip([cell({ mv: 900 }), cell({ region: 'us' })])
    await row('EU')
    expect(
      screen.getByRole('link', { name: 'EU' }).getAttribute('href'),
    ).toMatch(/^\/eu\/pvp\/horde\/items\/25(\?|$)/)
    expect(screen.queryByRole('link', { name: 'NA' })).toBeNull()
    expect(screen.getByRole('rowheader', { name: 'NA' })).toBeTruthy()
  })
})
