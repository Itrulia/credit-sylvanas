import {
  createFileRoute,
  notFound,
  stripSearchParams,
} from '@tanstack/react-router'
import type { NotFoundRouteProps } from '@tanstack/react-router'
import { useEffect } from 'react'
import { useSuspenseQuery } from '@tanstack/react-query'
import { houseLabel, houseLabelFor } from '#/config/houses'
import { REGION_INFO, regionLabel } from '#/config/regions'
import { Freshness } from '#/components/freshness'
import { FavouriteButton } from '#/components/item/favourite-button'
import { Icon } from '#/components/icon'
import { WowheadLink } from '#/components/wowhead-link'
import { Badge } from '#/components/ui/badge'
import { InfoPopover } from '#/components/info-popover'
import { ItemNotFound, NotInHouse } from '#/components/item/item-not-found'
import { PriceBlock, isVolatile } from '#/components/item/price-block'
import { HousePrices } from '#/components/item/house-prices'
import { itemPageState } from '#/components/item/page-state'
import { RegionStrip } from '#/components/item/region-strip'
import { StatsGrid } from '#/components/item/stats-grid'
import { m } from '#/paraglide/messages.js'
import { track } from '#/lib/analytics'
import { formatDate } from '#/lib/format'
import { formatMoney, moneyText } from '#/lib/money'
import { ITEM_DEFAULTS, ItemIdParam, itemSearch } from '#/lib/search'
import type { Faction, HouseRuleset, Region } from '#/lib/search'
import { rememberRecent } from '#/lib/saved-items'
import { breadcrumbLd, pageHead } from '#/lib/seo'
import { itemName } from '#/lib/wowhead'
import { itemHistoryQuery, itemQuery } from '#/server/fns/item'

export const Route = createFileRoute(
  '/$region/$ruleset/$faction/items/$itemId',
)({
  ssr: true,
  validateSearch: itemSearch,
  search: { middlewares: [stripSearchParams(ITEM_DEFAULTS)] },
  beforeLoad: ({ params }) => {
    const parsed = ItemIdParam.safeParse(params.itemId)
    if (!parsed.success || String(parsed.data) !== params.itemId) {
      throw notFound({ data: { kind: 'item', value: params.itemId } })
    }
    return { itemId: parsed.data }
  },
  // the four ranges filter the 90-day payload in render and never refetch
  loader: async ({ context }) => {
    const { region, ruleset, faction, itemId } = context
    const item = await context.queryClient.ensureQueryData(
      itemQuery({ region, ruleset, faction, itemId }),
    )
    const state = itemPageState(item)
    // another house, or this house in another region, is a 200 (NotInHouse)
    if (!item.item || state === 'notFound') {
      throw notFound({
        data: { kind: 'item', value: String(itemId), item: item.item },
      })
    }
    const listed = state === 'listed'
    if (listed) {
      void context.queryClient.prefetchQuery(
        itemHistoryQuery({ region, ruleset, faction, itemId }),
      )
    }
    return {
      name: itemName(item.item.name, item.item.id),
      listed,
      // the headline price: TSM's market value, else the live lowest buyout
      value: item.tsm?.mv ?? item.live?.minBuyout ?? null,
      kind: item.tsm ? 'value' : item.live?.minBuyout ? 'buyout' : 'none',
    }
  },
  head: ({ params, loaderData }) => {
    if (!loaderData) {
      return {}
    }
    const region = regionLabel(params.region)
    const house = houseLabelFor(params.ruleset, params.faction)
    const { name, value, kind, listed } = loaderData
    const base = `/${params.region}/${params.ruleset}/${params.faction}`
    if (!listed) {
      return pageHead(
        m.item_notInHouseHeadTitle({ name, region, house }),
        undefined,
        true,
      )
    }
    const head = pageHead(
      m.item_headTitle({ name, region, house }),
      m.item_headDescription({
        name,
        region,
        house,
        kind,
        value: value === null ? '' : moneyText(formatMoney(value)),
      }),
    )
    return {
      ...head,
      scripts: [
        breadcrumbLd([
          { name: m.market_heading({ region, house }), path: base },
          { name: m.shell_navItems(), path: `${base}/items` },
          { name, path: `${base}/items/${params.itemId}` },
        ]),
      ],
    }
  },
  component: ItemDetail,
  notFoundComponent: ItemMissing,
})

function ItemDetail() {
  const { region, ruleset, faction, itemId } = Route.useRouteContext()
  const input = { region, ruleset, faction, itemId }
  const { data } = useSuspenseQuery(itemQuery(input))
  useEffect(() => track('item_view', { itemId, region }), [itemId, region])
  const storedName = data.item?.name
  useEffect(() => {
    if (storedName !== undefined) {
      rememberRecent({ region, ruleset, faction, itemId, name: storedName })
    }
  }, [faction, itemId, region, ruleset, storedName])
  if (!data.item) {
    return null
  }
  const { item, tsm } = data
  if (itemPageState(data) !== 'listed') {
    return (
      <NotInHouse
        region={region}
        ruleset={ruleset}
        faction={faction}
        item={item}
        houses={data.houses}
        regions={data.regions}
      />
    )
  }
  const shortHouse = houseLabel(ruleset, faction)
  const house = `${REGION_INFO[region].name} ${shortHouse}`
  const dropped =
    tsm !== null && data.houseLastDay !== null && tsm.day < data.houseLastDay
  return (
    <div className="page-wrap py-6">
      <header className="flex flex-col gap-2">
        <h1 tabIndex={-1} className="text-display">
          {itemName(item.name, item.id)}
        </h1>
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          <span className="font-mono text-muted-foreground">
            {m.item_idLabel({ id: item.id })}
          </span>
          <WowheadLink id={item.id} />
          <FavouriteButton
            region={region}
            ruleset={ruleset}
            faction={faction}
            itemId={item.id}
            name={item.name}
          />
          {tsm && isVolatile(tsm.mv, tsm.hist) && (
            <span className="inline-flex items-center">
              <Badge variant="outline">{m.item_volatileBadge()}</Badge>
              <InfoPopover term="volatile" />
            </span>
          )}
        </p>
      </header>

      {dropped && (
        <div
          role="status"
          className="mt-4 flex items-start gap-2 rounded-md border border-warning-border bg-warning-subtle px-3 py-2 text-sm"
        >
          <Icon name="warning" className="mt-0.5 text-warning-text" />
          <p>
            <strong>
              {m.item_droppedTitle({
                house,
                date: formatDate(data.houseLastDay ?? tsm.day),
              })}
            </strong>{' '}
            {m.item_droppedBody({ date: formatDate(tsm.day) })}
          </p>
        </div>
      )}

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <PriceBlock
            tsm={tsm}
            live={data.live}
            regionSales={data.regionSales}
            region={region}
            house={house}
          />
        </div>
        <div className="lg:col-span-4">
          <RegionStrip
            itemId={item.id}
            region={region}
            house={shortHouse}
            regions={data.regions}
          />
        </div>
      </div>

      <StatsGrid input={input} house={house} />

      <HousePrices
        region={region}
        ruleset={ruleset}
        faction={faction}
        itemId={item.id}
        houses={data.houses}
      />

      <Freshness
        className="mt-8"
        updatedAt={tsm?.updatedAt ?? null}
        fetchedAt={null}
      />
    </div>
  )
}

function ItemMissing({ data }: NotFoundRouteProps) {
  const { region, ruleset, faction } = Route.useParams()
  const value = (data as { value?: string } | undefined)?.value ?? ''
  if (!ItemIdParam.safeParse(value).success) {
    return (
      <ItemNotFound
        region={region as Region}
        value={value}
        result={undefined}
      />
    )
  }
  return (
    <KnownIdMissing
      region={region as Region}
      ruleset={ruleset as HouseRuleset}
      faction={faction as Faction}
      itemId={Number(value)}
    />
  )
}

function KnownIdMissing(props: {
  region: Region
  ruleset: HouseRuleset
  faction: Faction
  itemId: number
}) {
  // the loader already put this result in the cache
  const { data } = useSuspenseQuery(itemQuery(props))
  return (
    <ItemNotFound
      region={props.region}
      value={String(props.itemId)}
      result={data}
    />
  )
}
