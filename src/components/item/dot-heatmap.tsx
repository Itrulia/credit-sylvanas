import { REGION_INFO } from '#/config/regions'
import { ChartFigure } from '#/components/chart-figure'
import { Delta } from '#/components/delta'
import { Money } from '#/components/money'
import { m } from '#/paraglide/messages.js'
import { binFill, binInk, binOf } from '#/lib/bins'
import {
  formatDate,
  formatDayLong,
  formatNumber,
  formatPct,
} from '#/lib/format'
import type { Region, StatRange } from '#/lib/search'
import { CardNote, StatCard, StatTable } from './stat-card'
import type { DotGrid } from './stats'
import {
  RANGE_DAYS,
  dailyGrid,
  heatmapSummary,
  inRange,
  rangeNote,
} from './stats'

const CELL = 44
const SQUARE = 40
const LEFT = 32
const TOP = 20
const MIN_DAYS = 7

/** Weekday heatmap: one square per cell, coloured by the diverging bin vs the median. */
export function DotHeatmap({ grid, label }: { grid: DotGrid; label: string }) {
  const width = LEFT + grid.columns.length * CELL
  const height = TOP + grid.rows.length * CELL
  return (
    <div className="relative overflow-x-auto">
      <svg
        role="img"
        aria-label={label}
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="text-muted-foreground"
      >
        {grid.columns.map((c, i) => (
          <text
            key={c.key}
            x={LEFT + i * CELL + CELL / 2}
            y={TOP - 6}
            textAnchor="middle"
            className="fill-current text-micro"
          >
            {c.label}
          </text>
        ))}
        {grid.rows.map((r, i) => (
          <text
            key={r}
            x={0}
            y={TOP + i * CELL + CELL / 2 + 4}
            className="fill-current text-micro"
          >
            {r}
          </text>
        ))}
        {grid.cells.map((c) => {
          const ratio = grid.median ? c.value / grid.median - 1 : null
          const bin = binOf(ratio)
          const cx = LEFT + c.col * CELL + CELL / 2
          const cy = TOP + c.row * CELL + CELL / 2
          return (
            <g key={`${c.col}:${c.row}`}>
              <rect
                x={cx - SQUARE / 2}
                y={cy - SQUARE / 2}
                width={SQUARE}
                height={SQUARE}
                rx={3}
                fill={binFill(bin ?? 0)}
                stroke="var(--input)"
                strokeWidth={1}
              />
              {ratio !== null && (
                <text
                  x={cx}
                  y={cy}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill={`var(${binInk(bin)})`}
                  className="text-[11px] tabular-nums"
                >
                  {formatPct(ratio, { decimals: 0 })}
                </text>
              )}
            </g>
          )
        })}
      </svg>
    </div>
  )
}

export interface HeatmapCardProps {
  /** value: this house's TSM market value; sales: region-wide sold per day */
  kind: 'value' | 'sales'
  /** the full 90-day history */
  points: readonly { day: number; value: number }[]
  region: Region
  /** the house's full name, "NA PvP Alliance" */
  house: string
  range: StatRange
  onRangeChange: (range: StatRange) => void
}

const TITLE = {
  value: m.item_heatmapValueTitle,
  sales: m.item_heatmapSalesTitle,
}

/** Cards 3 and 4: weekday heatmaps of this house's market value and the region's sales. */
export function HeatmapCard({
  kind,
  points,
  region,
  house,
  range,
  onRangeChange,
}: HeatmapCardProps) {
  const name = REGION_INFO[region].name
  const title = TITLE[kind]()
  const days = RANGE_DAYS[range]
  const daily = inRange(points, range)
  // sales exist only per region: say so on the card, whatever it shows
  const regionWide =
    kind === 'sales' ? m.item_salesRegionWide({ region: name }) : null

  let body
  if (daily.length < MIN_DAYS) {
    const first = points.at(0)
    body = (
      <CardNote title={m.item_heatmapNeedsWeek()}>
        <p>
          {m.item_heatmapProgress({
            n: daily.length,
            min: MIN_DAYS,
            scope:
              kind === 'sales'
                ? m.item_scopeRegion({ region: name })
                : m.item_scopeHouse({ house }),
          })}{' '}
          {points.length >= MIN_DAYS
            ? m.item_heatmapPickRange()
            : first &&
              m.item_heatmapFirstWeek({
                date: formatDate(first.day + MIN_DAYS - 1),
              })}
        </p>
      </CardNote>
    )
  } else if (kind === 'sales' && daily.every((d) => d.value === 0)) {
    body = (
      <CardNote title={m.item_noSalesTitle()}>
        <p>{m.item_noSalesBody({ region: name, days })}</p>
        <p>{regionWide}</p>
      </CardNote>
    )
  } else {
    const grid = dailyGrid(daily)
    const summary = heatmapSummary(grid, range)
    const caption =
      kind === 'sales'
        ? m.item_heatmapSalesCaption({ days })
        : m.item_heatmapValueCaption({ days })
    const fmt = (v: number) =>
      kind === 'value' ? (
        <Money copper={Math.round(v)} />
      ) : (
        m.item_perDay({ n: formatNumber(v, 1) })
      )
    const reference = m.item_rangeMedianReference({ days })
    // newest first
    const rows = [...grid.cells].reverse().map((c) => ({
      key: c.day,
      cells: [
        formatDayLong(c.day),
        fmt(c.value),
        <Delta
          key="d"
          mode="vsMedian"
          reference={reference}
          value={grid.median ? c.value / grid.median - 1 : null}
        />,
      ],
    }))
    body = (
      <ChartFigure
        summary={summary}
        footer={
          <p className="text-muted-foreground">
            {[caption, rangeNote(range, points.length), regionWide]
              .filter(Boolean)
              .join(' ')}
          </p>
        }
        table={() => (
          <StatTable
            caption={m.item_tableCaption({
              title,
              scope: kind === 'sales' ? name : house,
            })}
            head={[
              m.item_dayColumn(),
              kind === 'value'
                ? m.shell_glossaryMarketValueLabel()
                : m.shell_glossarySoldPerDayLabel(),
              m.item_vsMedianColumn(),
            ]}
            rows={rows}
          />
        )}
      >
        <DotHeatmap grid={grid} label={summary} />
      </ChartFigure>
    )
  }

  return (
    <StatCard title={title} range={range} onRangeChange={onRangeChange}>
      {body}
    </StatCard>
  )
}
