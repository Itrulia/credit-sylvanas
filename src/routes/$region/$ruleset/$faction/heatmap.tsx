import {
  Link,
  createFileRoute,
  stripSearchParams,
  useRouterState,
} from '@tanstack/react-router'
import { useSuspenseQuery } from '@tanstack/react-query'
import { DivergingLegend } from '#/components/diverging-legend'
import { CrossRegionTable } from '#/components/heatmap/cross-region-table'
import { DailyChangeSection } from '#/components/heatmap/daily-change-section'
import { HeatmapControls } from '#/components/heatmap/heatmap-controls'
import { MomentumGrid } from '#/components/heatmap/momentum-grid'
import { SectionBoundary } from '#/components/section-boundary'
import { StatePanel } from '#/components/state-panel'
import { houseLabel, houseLabelFor } from '#/config/houses'
import { REGION_INFO, regionLabel } from '#/config/regions'
import { m } from '#/paraglide/messages.js'
import { track } from '#/lib/analytics'
import { HEATMAP_DEFAULTS, heatmapSearch } from '#/lib/search'
import { pageHead } from '#/lib/seo'
import { dailyChangeQuery, heatmapQuery } from '#/server/fns/heatmap'

export const Route = createFileRoute('/$region/$ruleset/$faction/heatmap')({
  ssr: true,
  validateSearch: heatmapSearch,
  search: { middlewares: [stripSearchParams(HEATMAP_DEFAULTS)] },
  // sort and metric are applied in render and never refetch
  loaderDeps: ({ search }) => ({ n: search.n }),
  loader: async ({ context, deps }) => {
    const input = { region: context.region, n: deps.n }
    // the day-by-day table is the largest payload and below the fold: stream it
    void context.queryClient.prefetchQuery(dailyChangeQuery(input))
    await context.queryClient.ensureQueryData(heatmapQuery(input))
  },
  head: ({ params }) => {
    const name = regionLabel(params.region)
    const house = houseLabelFor(params.ruleset, params.faction)
    return pageHead(
      m.heatmap_headTitle({ region: name, house }),
      m.heatmap_headDescription({ region: name, house }),
    )
  },
  component: Heatmaps,
})

function Heatmaps() {
  const { region, ruleset, faction } = Route.useRouteContext()
  const { n, sort, metric } = Route.useSearch()
  const navigate = Route.useNavigate()
  // a new n keeps the old tables on screen, dimmed, until the loader finishes
  const busy = useRouterState({ select: (s) => s.isLoading })
  const { data } = useSuspenseQuery(heatmapQuery({ region, n }))
  const name = REGION_INFO[region].name

  return (
    <div className="page-wrap space-y-8 py-6">
      <header className="space-y-1">
        <h1 className="text-display">
          {m.heatmap_pageTitle({
            region: name,
            house: houseLabel(ruleset, faction),
          })}
        </h1>
        <p className="text-sm text-muted-foreground">
          {m.shell_regionWideNote({ region: name })}
        </p>
      </header>

      <HeatmapControls
        n={n}
        metric={metric}
        onN={(next) =>
          navigate({ search: (prev) => ({ ...prev, n: next }), replace: true })
        }
        onMetric={(next) => {
          track('heatmap_metric_change', { metric: next })
          void navigate({
            search: (prev) => ({ ...prev, metric: next }),
            replace: true,
          })
        }}
      />

      {data.rows.length === 0 ? (
        <StatePanel
          title={m.heatmap_emptyTitle({ region: name })}
          actions={
            <Link
              to="/$region/$ruleset/$faction/items"
              params={{ region, ruleset, faction }}
              className="underline"
            >
              {m.heatmap_emptyLink()}
            </Link>
          }
        >
          <p>{m.heatmap_emptyBody()}</p>
        </StatePanel>
      ) : (
        <>
          <CrossRegionTable
            region={region}
            rows={data.rows}
            regionsWithData={data.regionsWithData}
            n={n}
            sort={sort}
            metric={metric}
            busy={busy}
            onSort={(next) => {
              track('table_sort', { column: next })
              void navigate({
                search: (prev) => ({ ...prev, sort: next }),
                replace: true,
                resetScroll: false,
              })
            }}
          />
          <MomentumGrid region={region} rows={data.rows} busy={busy} />
          <section aria-labelledby="day-by-day" className="space-y-3">
            <h2 id="day-by-day" className="text-title" tabIndex={-1}>
              {m.heatmap_dailyTitle()}
            </h2>
            <p className="max-w-prose text-sm">{m.heatmap_dailyIntro()}</p>
            <DivergingLegend
              labels={[
                m.heatmap_dailyLegendFell(),
                m.heatmap_dailyLegendRose(),
              ]}
            />
            <SectionBoundary headingId="day-by-day">
              <DailyChangeSection region={region} n={n} busy={busy} />
            </SectionBoundary>
          </section>
        </>
      )}
    </div>
  )
}
