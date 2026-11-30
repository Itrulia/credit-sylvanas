import { defineChart, lineY } from '@tanstack/charts'
import { Chart } from '@tanstack/charts/react/tooltip'
import { scalePoint } from '@tanstack/charts/scales/point'
import { tooltip } from '@tanstack/charts/tooltip'
import { REGIONS, REGION_INFO } from '#/config/regions'
import { ChartFigure } from '#/components/chart-figure'
import { Money } from '#/components/money'
import { m } from '#/paraglide/messages.js'
import { formatDate, formatDayLong } from '#/lib/format'
import type { Region, StatRange } from '#/lib/search'
import type { ItemHistory } from '#/server/types'
import {
  CHART_HEIGHT,
  CHART_INITIAL_WIDTH,
  ChartTip,
  Swatch,
  dayAxis,
  endMarks,
  moneyAxis,
} from './chart-parts'
import { CardNote, StatCard, StatTable } from './stat-card'
import { compareSummary, inRange, rangeNote } from './stats'

// fixed per region, so a region looks the same on every item
const DASH: Record<Region, string | undefined> = {
  us: undefined,
  eu: '6 3',
}

interface Series {
  key: string
  label: string
  legend: string
  color: string
  dash?: string
  width: number
  points: { day: number; mv: number }[]
}

export interface RegionCompareCardProps {
  /** this house's TSM market value */
  points: readonly { day: number; mv: number }[]
  /** the same house in the other regions */
  others: ItemHistory['others']
  region: Region
  /** "PvP Alliance", without the region */
  house: string
  range: StatRange
  onRangeChange: (range: StatRange) => void
}

/** Card 2: this house against the same ruleset and faction in the other regions. */
export function RegionCompareCard({
  points,
  others,
  region,
  house,
  range,
  onRangeChange,
}: RegionCompareCardProps) {
  const title = m.item_compareRegionsTitle()
  const name = REGION_INFO[region].name
  const end = points.at(-1)?.day
  const own = inRange(points, range, end)

  const byRegion = new Map<Region, { day: number; mv: number }[]>([
    [region, own],
    ...others.map((o) => [o.region, inRange(o.points, range, end)] as const),
  ])
  const series: Series[] = REGIONS.flatMap((r) => {
    const pts = byRegion.get(r) ?? []
    if (pts.length < 2) {
      return []
    }
    const current = r === region
    return [
      {
        key: r,
        label: REGION_INFO[r].name,
        legend: current
          ? m.item_thisRegionSeries({ region: REGION_INFO[r].name })
          : REGION_INFO[r].name,
        color: `var(--region-${r})`,
        dash: DASH[r],
        width: current ? 2.5 : 1.5,
        points: pts,
      },
    ]
  })
  const span = own.length ? own.at(-1)!.day - own[0].day + 1 : 0
  const summary = compareSummary(
    own,
    series
      .filter((s) => s.key !== region)
      .map((s) => ({ region: s.key as Region, points: s.points })),
    region,
    house,
    span,
  )
  let empty = null
  if (own.length < 2) {
    // house history is days old: say when it starts instead of a blank chart
    const first = points[0] as { day: number } | undefined
    empty = first ? (
      <CardNote title={m.item_historyStarts({ date: formatDate(first.day) })}>
        <p>{m.item_compareHint()}</p>
      </CardNote>
    ) : (
      <CardNote title={m.item_compareHint()} />
    )
  } else if (series.length < 2) {
    empty = (
      <CardNote title={m.item_onlyRegionHistory({ region: name })}>
        <p>{m.item_otherRegionsHint()}</p>
      </CardNote>
    )
  }

  const merged = new Map<number, Record<string, number>>()
  for (const s of series) {
    for (const p of s.points) {
      const row = merged.get(p.day) ?? { day: p.day }
      row[s.key] = p.mv
      merged.set(p.day, row)
    }
  }
  const rows = [...merged.values()].sort((a, b) => a.day - b.day)
  const count = rows.length

  const byDay = new Map(rows.map((r) => [r.day, r]))
  const tip = (day: number | undefined) => {
    const r = day === undefined ? undefined : byDay.get(day)
    return r ? (
      <ChartTip
        day={r.day}
        rows={series.map((s) => ({
          key: s.key,
          label: s.label,
          color: s.color,
          dash: s.dash,
          value: <Money copper={r[s.key] ?? null} />,
        }))}
      />
    ) : null
  }

  const days = rows.map((r) => r.day)
  const definition = defineChart({
    marks: series.flatMap((s) => [
      lineY(s.points, {
        id: s.key,
        x: 'day',
        y: 'mv',
        stroke: s.color,
        strokeWidth: s.width,
        strokeDasharray: s.dash,
      }),
      ...endMarks(s.points, {
        key: s.key,
        y: (p) => p.mv,
        color: s.color,
        label: s.label,
        dots: count <= 6 ? 'every' : s.key === region ? 'last' : 'none',
      }),
    ]),
    scales: {
      x: { scale: scalePoint<number>().domain(days), axis: dayAxis(days) },
      y: moneyAxis(series.flatMap((s) => s.points.map((p) => p.mv))),
    },
    focus: 'group-x',
    maxFocusDistance: Number.POSITIVE_INFINITY,
    tooltip: { use: tooltip, anchor: 'group-center' },
  })

  return (
    <StatCard title={title} range={range} onRangeChange={onRangeChange}>
      {empty ?? (
        <ChartFigure
          summary={summary}
          footer={
            <p className="text-muted-foreground">
              {[
                own.length <= 6
                  ? m.item_historyNote({
                      n: own.length,
                      date: formatDate(own[0].day),
                    })
                  : null,
                rangeNote(range, points.length),
              ]
                .filter(Boolean)
                .join(' ')}
            </p>
          }
          table={() => (
            <StatTable
              caption={m.item_tableCaption({
                title,
                scope: m.item_compareTableScope({ house }),
              })}
              head={[m.item_dayColumn(), ...series.map((s) => s.label)]}
              rows={[...rows].reverse().map((r) => ({
                key: r.day,
                cells: [
                  formatDayLong(r.day),
                  ...series.map((s) => (
                    <Money key={s.key} copper={r[s.key] ?? null} />
                  )),
                ],
              }))}
            />
          )}
        >
          <ul
            aria-label={m.item_regionsLegend()}
            className="flex flex-wrap gap-x-4 gap-y-1 text-micro"
          >
            {series.map((s) => (
              <li key={s.key} className="inline-flex items-center gap-1.5">
                <Swatch color={s.color} dash={s.dash} />
                {s.legend}
              </li>
            ))}
          </ul>
          <Chart
            definition={definition}
            ariaLabel={title}
            height={CHART_HEIGHT}
            initialWidth={CHART_INITIAL_WIDTH}
            className="text-muted-foreground"
            renderTooltipBody={(ctx) => tip(ctx.points[0]?.datum.day)}
          />
        </ChartFigure>
      )}
    </StatCard>
  )
}
