import { Outlet, createFileRoute, notFound } from '@tanstack/react-router'
import type { ErrorComponentProps } from '@tanstack/react-router'
import { useSuspenseQuery } from '@tanstack/react-query'
import { isRegion } from '#/config/regions'
import { ContextBar } from '#/components/context-bar'
import { ErrorPage } from '#/components/error-page'
import { NoData } from '#/components/no-data'
import { StaleBanner, isStale } from '#/components/stale-banner'
import { noDataError, noDataRegion } from '#/lib/errors'
import { Faction, HouseRuleset } from '#/lib/search'
import type { Region } from '#/lib/search'
import { regionStatusQuery } from '#/server/fns/status'

export const Route = createFileRoute('/$region/$ruleset/$faction')({
  ssr: true,
  // unknown segments are a 404, never a redirect to some default house
  beforeLoad: async ({ params, context }) => {
    const ruleset = HouseRuleset.safeParse(params.ruleset)
    const faction = Faction.safeParse(params.faction)
    if (!ruleset.success || !faction.success) {
      throw notFound({
        data: {
          kind: 'house',
          value: `${params.ruleset}/${params.faction}`,
        },
      })
    }
    const { region } = context
    // still region data until the per-house status lands
    const status = await context.queryClient.ensureQueryData(
      regionStatusQuery({ region }),
    )
    if (!status.hasData) {
      // getRegionStatus already set 503 and no-store on the response
      throw noDataError(region)
    }
    return { region, ruleset: ruleset.data, faction: faction.data }
  },
  component: HouseLayout,
  errorComponent: HouseError,
})

function HouseLayout() {
  const { region, ruleset, faction } = Route.useRouteContext()
  const { data: status } = useSuspenseQuery(regionStatusQuery({ region }))
  return (
    <>
      <ContextBar
        ruleset={ruleset}
        faction={faction}
        updatedAt={status.updatedAt}
        fetchedAt={status.fetchedAt}
      />
      {isStale(status.updatedAt, Date.now() / 1000) &&
        status.updatedAt !== null && (
          <div className="page-wrap pt-3">
            <StaleBanner updatedAt={status.updatedAt} />
          </div>
        )}
      <Outlet />
    </>
  )
}

function HouseError(props: ErrorComponentProps) {
  const region = noDataRegion(props.error)
  if (region && isRegion(region)) {
    return <RegionNoData region={region} />
  }
  return <ErrorPage {...props} />
}

function RegionNoData({ region }: { region: Region }) {
  const { data: status } = useSuspenseQuery(regionStatusQuery({ region }))
  return <NoData region={region} status={status} />
}
