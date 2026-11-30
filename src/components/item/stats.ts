// Pure helpers for the item statistics cards (DESIGN §5): range filter,
// weekday bucketing and the summary sentences.
import { REGION_INFO } from '#/config/regions'
import { m } from '#/paraglide/messages.js'
import { formatDate, formatDay, formatNumber, formatPct } from '#/lib/format'
import { median } from '#/lib/median'
import { formatMoney, moneyText } from '#/lib/money'
import type { Region, StatRange } from '#/lib/search'

export const RANGE_DAYS: Record<StatRange, number> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
}
export const RANGE_OPTIONS: {
  value: StatRange
  label: string
  long: string
}[] = (['7d', '30d', '90d'] as const).map((value) => ({
  value,
  label: m.item_rangeShort({ days: RANGE_DAYS[value] }),
  long: m.item_rangeLong({ days: RANGE_DAYS[value] }),
}))

/** Points within the last N calendar days up to `endDay` (default: the last point). */
export function inRange<T extends { day: number }>(
  points: readonly T[],
  range: StatRange,
  endDay = points.at(-1)?.day,
): T[] {
  if (endDay === undefined) {
    return []
  }
  const from = endDay - RANGE_DAYS[range] + 1
  return points.filter((p) => p.day >= from && p.day <= endDay)
}

export const rangeNote = (range: StatRange, daysWeHave: number) =>
  daysWeHave < RANGE_DAYS[range] ? m.item_rangeNote({ n: daysWeHave }) : null

/** Monday = 0 … Sunday = 6. Day 0 (1 Jan 1970) was a Thursday. */
export const weekdayOf = (day: number) => (((day + 3) % 7) + 7) % 7
export const mondayOf = (day: number) => day - weekdayOf(day)

export const WEEKDAYS = Array.from({ length: 7 }, (_, weekday) =>
  m.item_weekdayShort({ weekday }),
)

export interface DotCell {
  col: number
  row: number
  value: number
  day: number
}

export interface DotGrid {
  columns: { key: number; label: string }[]
  rows: string[]
  cells: DotCell[]
  median: number | null
  /** distinct days behind the grid */
  days: number
}

export const rangeMedian = (values: readonly number[]) => median(values)

/** 7 weekday rows by one column per ISO week; one dot per day with a value. */
export function dailyGrid(points: readonly { day: number; value: number }[]) {
  const first = points[0]?.day ?? 0
  const start = mondayOf(first)
  const weeks = points.length
    ? Math.floor((mondayOf(points.at(-1)!.day) - start) / 7) + 1
    : 0
  const grid: DotGrid = {
    columns: Array.from({ length: weeks }, (_, i) => ({
      key: start + i * 7,
      label: formatDay(start + i * 7),
    })),
    rows: WEEKDAYS,
    cells: points.map((p) => ({
      col: Math.floor((p.day - start) / 7),
      row: weekdayOf(p.day),
      value: p.value,
      day: p.day,
    })),
    median: rangeMedian(points.map((p) => p.value)),
    days: points.length,
  }
  return grid
}

// within +-0.5% counts as flat, as in <Delta>
const FLAT = 0.005
const money = (copper: number) => moneyText(formatMoney(copper))
// the selector the summary messages read
const side = (ratio: number) => (ratio < 0 ? 'below' : 'above')
const pct = (ratio: number) => formatPct(ratio, { sign: false })
const mean = (values: readonly number[]) =>
  values.reduce((a, b) => a + b, 0) / values.length

/** Card 1 summary of the TSM market value, plus the Blizzard quantities when there are any. */
export function valueSummary(
  points: readonly { day: number; mv: number }[],
  quantities: readonly number[] = [],
) {
  const last = points.at(-1)
  if (!last) {
    return ''
  }
  const first = points[0]
  const n = last.day - first.day + 1
  const change = first.mv > 0 ? last.mv / first.mv - 1 : 0
  const low = points.reduce((a, b) => (b.mv < a.mv ? b : a))
  const parts = [
    Math.abs(change) < FLAT
      ? m.item_valueSteady({ value: money(last.mv), n })
      : m.item_valueChanged({
          direction: change < 0 ? 'fell' : 'rose',
          pct: pct(change),
          n,
          from: money(first.mv),
          to: money(last.mv),
        }),
    m.item_valueLow({ value: money(low.mv), date: formatDay(low.day) }),
  ]
  if (quantities.length) {
    const avg = mean(quantities)
    parts.push(m.item_valueListed({ n: formatNumber(avg, avg < 10 ? 1 : 0) }))
  }
  return parts.join(' ')
}

type Series = readonly { day: number; mv: number }[]

/** Mean of own / median(all regions that day) - 1, over days with 2+ regions. */
export function compareSummary(
  own: Series,
  others: readonly { region: Region; points: Series }[],
  region: Region,
  /** "PvP Alliance": the house compared across regions */
  house: string,
  days: number,
) {
  const ratios: number[] = []
  for (const p of own) {
    const values = [
      p.mv,
      ...others.flatMap((o) =>
        o.points.filter((q) => q.day === p.day).map((q) => q.mv),
      ),
    ]
    const mid = median(values)
    if (values.length >= 2 && mid) {
      ratios.push(p.mv / mid - 1)
    }
  }
  const k = 1 + others.filter((o) => o.points.length >= 2).length
  const avg = ratios.length ? mean(ratios) : 0
  return m.item_compareSummary({
    days,
    region: REGION_INFO[region].name,
    house,
    pct: pct(avg),
    side: side(avg),
    k,
  })
}

/**
 * Highest and lowest day. TSM values are multi-day averages, so the summary
 * names days, never a weekday.
 */
export function heatmapSummary(grid: DotGrid, range: StatRange) {
  if (!grid.median || grid.cells.length === 0) {
    return ''
  }
  const ref = grid.median
  const slots = grid.cells.map((c) => ({
    label: formatDate(c.day),
    value: c.value,
  }))
  const hi = slots.reduce((a, b) => (b.value > a.value ? b : a))
  const lo = slots.reduce((a, b) => (b.value < a.value ? b : a))
  const hiR = hi.value / ref - 1
  const loR = lo.value / ref - 1
  if (Math.abs(hiR) < FLAT && Math.abs(loR) < FLAT) {
    return m.item_heatmapFlatDaily({ days: RANGE_DAYS[range] })
  }
  return m.item_heatmapDailySummary({
    hi: hi.label,
    hiPct: pct(hiR),
    hiSide: side(hiR),
    lo: lo.label,
    loPct: pct(loR),
    loSide: side(loR),
    days: RANGE_DAYS[range],
  })
}
