import { houseLabel } from '#/config/houses'
import { Suspense } from 'react'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { SectionBoundary } from '#/components/section-boundary'
import { Skeleton } from '#/components/ui/skeleton'
import { m } from '#/paraglide/messages.js'
import { track } from '#/lib/analytics'
import type { StatRange } from '#/lib/search'
import { itemHistoryQuery } from '#/server/fns/item'
import type { ItemInput } from '#/server/fns/inputs'
import { CHART_HEIGHT } from './chart-parts'
import { HeatmapCard } from './dot-heatmap'
import { RegionCompareCard } from './region-compare-card'
import { ValueQuantityCard } from './value-quantity-card'

const FROM = '/$region/$ruleset/$faction/items/$itemId'
type Card = 'mv' | 'cmp' | 'heat' | 'sales'
const CARDS = [
  m.item_valueTitle(),
  m.item_compareRegionsTitle(),
  m.item_heatmapValueTitle(),
  m.item_heatmapSalesTitle(),
]

export interface StatsGridProps {
  input: ItemInput
  /** the house's full name, "NA PvP Alliance" */
  house: string
}

/** H2 "Statistics" and the 2×2 card grid, streamed in under its own boundary. */
export function StatsGrid({ input, house }: StatsGridProps) {
  return (
    <section aria-labelledby="stats-heading" className="mt-8">
      <h2 id="stats-heading" tabIndex={-1} className="text-title">
        {m.item_statsHeading()}
      </h2>
      <div className="mt-3">
        <SectionBoundary headingId="stats-heading">
          <Suspense fallback={<StatsSkeleton />}>
            <Cards input={input} house={house} />
          </Suspense>
        </SectionBoundary>
      </div>
    </section>
  )
}

function Cards({ input, house }: StatsGridProps) {
  const { data } = useSuspenseQuery(itemHistoryQuery(input))
  const search = useSearch({ from: FROM })
  const navigate = useNavigate({ from: FROM })
  // ranges filter the 90-day payload in render: a change never refetches
  const setter = (card: Card) => (range: StatRange) => {
    track('stats_range_change', { card, range })
    void navigate({
      search: (prev) => ({ ...prev, [`${card}Range`]: range }),
      replace: true,
      resetScroll: false,
    })
  }
  const shared = { region: input.region, house }
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <ValueQuantityCard
        house={house}
        points={data.points}
        live={data.live}
        range={search.mvRange}
        onRangeChange={setter('mv')}
      />
      <RegionCompareCard
        region={input.region}
        house={houseLabel(input.ruleset, input.faction)}
        points={data.points}
        others={data.others}
        range={search.cmpRange}
        onRangeChange={setter('cmp')}
      />
      <HeatmapCard
        {...shared}
        kind="value"
        points={data.points.map((p) => ({ day: p.day, value: p.mv }))}
        range={search.heatRange}
        onRangeChange={setter('heat')}
      />
      <HeatmapCard
        {...shared}
        kind="sales"
        points={data.sales.map((p) => ({ day: p.day, value: p.spd }))}
        range={search.salesRange}
        onRangeChange={setter('sales')}
      />
    </div>
  )
}

/** Four cards at their final size, static (no shimmer). */
function StatsSkeleton() {
  return (
    <div aria-busy="true" className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <p className="sr-only">{m.item_statsLoading()}</p>
      {CARDS.map((title) => (
        <div
          key={title}
          aria-hidden="true"
          className="flex flex-col gap-3 rounded-md border bg-card p-4"
        >
          <p className="text-base font-semibold">{title}</p>
          <Skeleton
            className="w-full rounded-md bg-muted"
            style={{ height: CHART_HEIGHT + 80 }}
          />
        </div>
      ))}
    </div>
  )
}
