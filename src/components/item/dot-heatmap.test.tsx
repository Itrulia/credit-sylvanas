// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HeatmapCard } from './dot-heatmap'

afterEach(cleanup)

const START = Date.parse('2026-11-02T00:00:00Z') / 86_400_000 // a Monday
const points = (n: number, value = (i: number) => 10_000 + (i % 7) * 500) =>
  Array.from({ length: n }, (_, i) => ({ day: START + i, value: value(i) }))

const base = {
  region: 'us' as const,
  house: 'NA PvP Alliance',
  range: '90d' as const,
  onRangeChange: vi.fn(),
}

describe('HeatmapCard', () => {
  it('shows the week-of-history empty state with 6 daily points', () => {
    render(<HeatmapCard {...base} kind="value" points={points(6)} />)
    expect(
      screen.getByText('The heatmap needs a week of daily updates.'),
    ).toBeTruthy()
    expect(
      screen.getByText(
        /We have 6 of 7 for this item on the NA PvP Alliance auction house/,
      ),
    ).toBeTruthy()
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('suggests a longer range when the short range is what hides the grid', () => {
    const history = points(30).filter((_, i) => i < 20 || i === 29)
    render(<HeatmapCard {...base} range="7d" kind="value" points={history} />)
    expect(screen.getByText(/Pick 30D or 90D to see more/)).toBeTruthy()
  })

  it('draws the daily grid with 7 points and a square per day', () => {
    render(<HeatmapCard {...base} kind="value" points={points(7)} />)
    const svg = screen.getByRole('img')
    expect(svg.getAttribute('aria-label')).toMatch(
      /^Highest on \d+ \w+ \d{4}, /,
    )
    expect(svg.querySelectorAll('rect')).toHaveLength(7)
    expect(screen.getByText(/Each square is one day/)).toBeTruthy()
    expect(screen.queryByText(/Bigger/)).toBeNull()
    // the squares print their own percentage, so no colour legend
    expect(screen.queryByText('±2%')).toBeNull()
    const sizes = new Set(
      [...svg.querySelectorAll('rect')].map((r) => r.getAttribute('width')),
    )
    expect(sizes.size).toBe(1)
  })

  it('prints the change vs the median inside every square', () => {
    render(<HeatmapCard {...base} kind="value" points={points(14)} />)
    const svg = screen.getByRole('img')
    const pcts = [...svg.querySelectorAll('text')].filter((t) =>
      /^(\+|−)?\d+%$/.test(String(t.textContent)),
    )
    expect(pcts).toHaveLength(svg.querySelectorAll('rect').length)
  })

  it('centres each week label on its column', () => {
    render(<HeatmapCard {...base} kind="value" points={points(30)} />)
    const svg = screen.getByRole('img')
    const centres = new Set(
      [...svg.querySelectorAll('rect')].map(
        (r) =>
          Number(r.getAttribute('x')) + Number(r.getAttribute('width')) / 2,
      ),
    )
    const labels = [...svg.querySelectorAll('text')].filter(
      (t) =>
        t.getAttribute('y') === svg.querySelector('text')?.getAttribute('y'),
    )
    expect(labels.length).toBeGreaterThan(1)
    for (const t of labels) {
      expect(t.getAttribute('text-anchor')).toBe('middle')
      expect(centres.has(Number(t.getAttribute('x')))).toBe(true)
    }
  })

  it('lists the same rows in the table toggle as the chart draws', async () => {
    render(<HeatmapCard {...base} kind="value" points={points(10)} />)
    const cells = screen.getByRole('img').querySelectorAll('rect').length
    await userEvent.click(screen.getByRole('button', { name: 'Show as table' }))
    const table = screen.getByRole('table')
    expect(within(table).getAllByRole('row')).toHaveLength(cells + 1)
    expect(table.textContent).toMatch(/the 90-day median/)
    expect(table.textContent).not.toMatch(/cross-region/)
  })

  it('shows no recorded sales on card 4 when every value is 0', () => {
    render(<HeatmapCard {...base} kind="sales" points={points(14, () => 0)} />)
    expect(screen.getByText('No recorded sales in this range.')).toBeTruthy()
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('labels card 4 region-wide, even before a week of data', () => {
    render(
      <HeatmapCard
        {...base}
        kind="sales"
        points={points(14, (i) => 3 + (i % 7))}
      />,
    )
    expect(
      screen.getByText(/these sales cover all NA auction houses/),
    ).toBeTruthy()
    expect(
      screen.getByText(/redder means more sales than usual, bluer fewer/),
    ).toBeTruthy()
    cleanup()
    // the progress sentence names the region once, no second note
    render(<HeatmapCard {...base} kind="sales" points={points(3)} />)
    expect(
      screen.queryByText(/these sales cover all NA auction houses/),
    ).toBeNull()
    expect(screen.getAllByText(/all NA auction houses/)).toHaveLength(1)
  })

  it('names no first-week date for a house without TSM history', () => {
    render(<HeatmapCard {...base} kind="value" points={[]} />)
    expect(screen.getByText(/We have 0 of 7/)).toBeTruthy()
    expect(screen.queryByText(/first full week ends/)).toBeNull()
    expect(screen.queryByText(/1970/)).toBeNull()
  })
})
