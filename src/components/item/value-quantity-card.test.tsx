// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { HistoryPoint, LivePoint } from '#/server/types'
import { renderToString } from 'react-dom/server'
import { ValueQuantityCard } from './value-quantity-card'

beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})
afterEach(cleanup)

const START = Date.parse('2026-11-02T00:00:00Z') / 86_400_000
const points = (n: number): HistoryPoint[] =>
  Array.from({ length: n }, (_, i) => ({
    day: START + i,
    mv: 10_000 + i * 100,
    hist: 10_000,
  }))
const live = (n: number, from = 0): LivePoint[] =>
  Array.from({ length: n }, (_, i) => ({
    day: START + from + i,
    minBuyout: 9_500,
    quantity: 4,
  }))
const base = {
  house: 'NA PvP Alliance',
  range: '30d' as const,
  onRangeChange: vi.fn(),
}
const noRealm = { live: [] }

describe('ValueQuantityCard', () => {
  it('shows the dated value card with 1 point', () => {
    render(<ValueQuantityCard {...base} {...noRealm} points={points(1)} />)
    expect(screen.getByText('Price history starts 2 Nov 2026.')).toBeTruthy()
    expect(
      screen.getByText(/Check back tomorrow for the first trend/),
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Show as table' })).toBeNull()
  })

  it('puts a dot on every point and states the history with 2 to 6 points', () => {
    render(<ValueQuantityCard {...base} {...noRealm} points={points(4)} />)
    expect(
      screen.getByText(/4 days of history \(since 2 Nov 2026\)/),
    ).toBeTruthy()
  })

  it('renders the chart in the server HTML', () => {
    const html = renderToString(
      <ValueQuantityCard {...base} {...noRealm} points={points(20)} />,
    )
    expect(html).toMatch(/<svg[^>]*class="[^"]*ts-chart/)
    expect(html).toContain('>Value<')
    expect(html).toContain('>Avg<')
  })

  it('draws a dot on every point of a short series, only the last otherwise', () => {
    const dots = (n: number) =>
      render(
        <ValueQuantityCard {...base} {...noRealm} points={points(n)} />,
      ).container.querySelectorAll('[data-ts-key^="end-dot"] circle')
    // two lines (value and 60-day average)
    expect(dots(4)).toHaveLength(8)
    cleanup()
    const long = dots(20)
    expect(long).toHaveLength(2)
    expect(
      [...long].some((c) => c.getAttribute('fill') === 'var(--brand-tomato)'),
    ).toBe(true)
  })

  it('draws a money axis, and a quantity axis with Blizzard days', () => {
    render(<ValueQuantityCard {...base} {...noRealm} points={points(20)} />)
    expect(screen.getByText('Market value', { selector: 'p' })).toBeTruthy()
    expect(screen.queryByText('Quantity listed', { selector: 'p' })).toBeNull()
    expect(screen.getByText(/Market value rose/)).toBeTruthy()
    expect(screen.getByText(/Showing all 20 days we have/)).toBeTruthy()
    cleanup()
    render(<ValueQuantityCard {...base} points={points(20)} live={live(20)} />)
    expect(screen.getByText('Quantity listed', { selector: 'p' })).toBeTruthy()
    expect(screen.getByText(/About 4 listed on an average day/)).toBeTruthy()
  })

  it('merges TSM and Blizzard days into one table, gaps left empty', async () => {
    render(
      <ValueQuantityCard {...base} points={points(10)} live={live(11, -1)} />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Show as table' }))
    const table = screen.getByRole('table', { name: /NA PvP Alliance/ })
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual([
      'Day',
      'Market value',
      '60-day average',
      'Lowest buyout',
      'Quantity listed',
    ])
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(12)
    expect(rows.at(-1)?.textContent).toContain('Sun 1 Nov 2026')
  })

  it('draws the buyout alone when TSM has not scanned the house yet', () => {
    render(<ValueQuantityCard {...base} points={[]} live={live(5)} />)
    expect(screen.getByText(/has no TradeSkillMaster scan/)).toBeTruthy()
    // the axis names what is drawn
    expect(screen.getByText('Lowest buyout')).toBeTruthy()
    expect(screen.queryByText('Market value')).toBeNull()
  })

  it('labels a lone Blizzard point as the lowest buyout', () => {
    render(<ValueQuantityCard {...base} points={[]} live={live(1)} />)
    expect(screen.getByText('Lowest buyout')).toBeTruthy()
    cleanup()
    render(<ValueQuantityCard {...base} {...noRealm} points={points(1)} />)
    expect(screen.getByText('Market value')).toBeTruthy()
  })

  it('says when the house has no history at all', () => {
    render(<ValueQuantityCard {...base} points={[]} live={[]} />)
    expect(
      screen.getByText('No history for this item on NA PvP Alliance yet.'),
    ).toBeTruthy()
  })

  it('lists the same days in the table as the chart draws', async () => {
    render(
      <ValueQuantityCard
        {...base}
        {...noRealm}
        range="7d"
        points={points(20)}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Show as table' }))
    const rows = within(screen.getByRole('table')).getAllByRole('row')
    expect(rows).toHaveLength(8)
    expect(rows[1].textContent).toContain('Sat 21 Nov 2026')
  })
})
