import { barY, defineChart, lineY } from '@tanstack/charts'
import { Chart } from '@tanstack/charts/react/tooltip'
import { scaleBand } from '@tanstack/charts/scales/band'
import { scaleLinear } from '@tanstack/charts/scales/linear'
import { tooltip } from '@tanstack/charts/tooltip'
import { ChartFigure } from '#/components/chart-figure'
import { Money } from '#/components/money'
import { m } from '#/paraglide/messages.js'
import { formatDate, formatDayLong, formatInt } from '#/lib/format'
import type { StatRange } from '#/lib/search'
import type { HistoryPoint, LivePoint } from '#/server/types'
import {
  CHART_HEIGHT,
  CHART_INITIAL_WIDTH,
  ChartTip,
  dayAxis,
  endMarks,
  moneyAxis,
} from './chart-parts'
import { CardNote, StatCard, StatTable } from './stat-card'
import { inRange, rangeNote, valueSummary } from './stats'

const C = {
  mv: 'var(--chart-1)',
  hist: 'var(--chart-2)',
  buyout: 'var(--chart-3)',
  qty: 'var(--chart-4)',
  tomato: 'var(--brand-tomato)',
}

export interface ValueQuantityCardProps {
  /** TSM, this house */
  points: HistoryPoint[]
  /** Blizzard, this house */
  live: LivePoint[]
  /** the house's full name, "NA PvP Alliance" */
  house: string
  range: StatRange
  onRangeChange: (range: StatRange) => void
}

interface Row {
  day: number
  mv: number | null
  hist: number | null
  minBuyout: number | null
  quantity: number | null
}

/** TSM and Blizzard days of one house on one row per day; a missing source stays null. */
function merge(points: HistoryPoint[], live: LivePoint[]): Row[] {
  const rows = new Map<number, Row>()
  const row = (day: number) =>
    rows.get(day) ??
    rows
      .set(day, { day, mv: null, hist: null, minBuyout: null, quantity: null })
      .get(day)!
  for (const p of points) {
    Object.assign(row(p.day), { mv: p.mv, hist: p.hist })
  }
  for (const l of live) {
    Object.assign(row(l.day), { minBuyout: l.minBuyout, quantity: l.quantity })
  }
  return [...rows.values()].sort((a, b) => a.day - b.day)
}

/** Card 1: this house's market value, 60-day average and lowest buyout, with the quantity listed. */
export function ValueQuantityCard({
  points,
  live,
  house,
  range,
  onRangeChange,
}: ValueQuantityCardProps) {
  const all = merge(points, live)
  const rows = inRange(all, range)
  const n = rows.length

  const title = m.item_valueTitle()
  let body
  if (n <= 1) {
    const only = rows[0] as Row | undefined
    body = only ? (
      <CardNote title={m.item_historyStarts({ date: formatDate(only.day) })}>
        <p>
          <span className="text-label">
            {only.mv === null
              ? m.shell_glossaryMinBuyoutLabel()
              : m.shell_glossaryMarketValueLabel()}
          </span>{' '}
          <Money copper={only.mv ?? only.minBuyout} />{' '}
          {m.item_onlyPointDate({ date: formatDayLong(only.day) })}
        </p>
        <p>{m.item_fillsInNote()}</p>
      </CardNote>
    ) : (
      <CardNote title={m.item_noHouseHistory({ house })} />
    )
  } else {
    const days = rows.map((r) => r.day)
    const short = n <= 6
    const tsmRows = rows.flatMap((r) =>
      r.mv === null ? [] : [{ day: r.day, mv: r.mv }],
    )
    const quantities = rows.flatMap((r) =>
      r.quantity === null ? [] : [r.quantity],
    )
    const hasQty = quantities.length > 0
    const notes = [
      short ? m.item_historyNote({ n, date: formatDate(rows[0].day) }) : null,
      rangeNote(range, all.length),
      m.item_valueSourcesNote(),
    ]
    const tip = (r: Row | undefined) =>
      r ? (
        <ChartTip
          day={r.day}
          rows={[
            {
              key: 'mv',
              label: m.shell_glossaryMarketValueLabel(),
              color: C.mv,
              value: <Money copper={r.mv} />,
            },
            {
              key: 'hist',
              label: m.shell_glossaryHistoricalLabel(),
              color: C.hist,
              dash: '4 3',
              value: <Money copper={r.hist} />,
            },
            {
              key: 'mb',
              label: m.shell_glossaryMinBuyoutLabel(),
              color: C.buyout,
              dash: '2 3',
              value: <Money copper={r.minBuyout} />,
            },
            {
              key: 'qty',
              label: m.item_quantityLabel(),
              color: C.qty,
              value: r.quantity === null ? '' : formatInt(r.quantity),
            },
          ]}
        />
      ) : null
    const lines = [
      {
        key: 'minBuyout',
        y: (r: Row) => r.minBuyout,
        color: C.buyout,
        dash: '2 3',
        width: 1.5,
        label: m.item_endLabelBuyout(),
      },
      {
        key: 'hist',
        y: (r: Row) => r.hist,
        color: C.hist,
        dash: '4 3',
        width: 1.5,
        label: m.item_endLabelAvg(),
      },
      {
        key: 'mv',
        y: (r: Row) => r.mv,
        color: C.mv,
        lastFill: C.tomato,
        width: 2,
        label: m.item_endLabelValue(),
      },
    ].filter((l) => rows.some((r) => l.y(r) !== null))
    const definition = defineChart({
      marks: [
        ...(hasQty
          ? [
              barY(rows, {
                id: 'qty',
                x: 'day',
                y: (r) => r.quantity ?? 0,
                yScale: 'qty',
                fill: C.qty,
              }),
            ]
          : []),
        ...lines.flatMap((l) => [
          lineY(rows, {
            id: l.key,
            x: 'day',
            y: l.y,
            stroke: l.color,
            strokeWidth: l.width,
            strokeDasharray: l.dash,
          }),
          ...endMarks(rows, { ...l, dots: short ? 'every' : 'last' }),
        ]),
      ],
      scales: {
        x: {
          // barCategoryGap 40%, lines sit on the band centres
          scale: scaleBand<number>().domain(days).padding(0.4),
          axis: dayAxis(days),
        },
        y: moneyAxis(rows.flatMap((r) => lines.map((l) => l.y(r)))),
        ...(hasQty
          ? {
              qty: {
                channel: 'y' as const,
                scale: scaleLinear().domain([0, Math.max(1, ...quantities)]),
                nice: 5,
                side: 'right' as const,
                axis: {
                  line: false,
                  ticks: {
                    count: 5,
                    size: 0,
                    // room for the end labels between the plot and this axis
                    padding: 40,
                    format: (v: number) => formatInt(v),
                  },
                },
              },
            }
          : {}),
      },
      focus: 'group-x',
      maxFocusDistance: Number.POSITIVE_INFINITY,
      tooltip: { use: tooltip, anchor: 'group-center' },
    })
    body = (
      <ChartFigure
        summary={
          tsmRows.length
            ? valueSummary(tsmRows, quantities)
            : m.item_valueNoTsm({ house })
        }
        footer={
          <p className="text-muted-foreground">
            {notes.filter(Boolean).join(' ')}
          </p>
        }
        table={() => (
          <StatTable
            caption={m.item_tableCaption({ title, scope: house })}
            head={[
              m.item_dayColumn(),
              m.shell_glossaryMarketValueLabel(),
              m.shell_glossaryHistoricalLabel(),
              m.shell_glossaryMinBuyoutLabel(),
              m.item_quantityLabel(),
            ]}
            rows={[...rows].reverse().map((r) => ({
              key: r.day,
              cells: [
                formatDayLong(r.day),
                <Money key="mv" copper={r.mv} />,
                <Money key="h" copper={r.hist} />,
                <Money key="mb" copper={r.minBuyout} />,
                r.quantity === null ? '' : formatInt(r.quantity),
              ],
            }))}
          />
        )}
      >
        <div className="flex justify-between">
          <p className="text-label">
            {tsmRows.length
              ? m.shell_glossaryMarketValueLabel()
              : m.shell_glossaryMinBuyoutLabel()}
          </p>
          {hasQty && <p className="text-label">{m.item_quantityLabel()}</p>}
        </div>
        <Chart
          definition={definition}
          ariaLabel={title}
          height={CHART_HEIGHT}
          initialWidth={CHART_INITIAL_WIDTH}
          className="text-muted-foreground"
          renderTooltipBody={(ctx) => tip(ctx.points[0]?.datum)}
        />
      </ChartFigure>
    )
  }

  return (
    <StatCard title={title} range={range} onRangeChange={onRangeChange}>
      {body}
    </StatCard>
  )
}
