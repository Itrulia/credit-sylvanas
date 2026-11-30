import { Link } from '@tanstack/react-router'
import { houseLabelFor } from '#/config/houses'
import { REGION_INFO } from '#/config/regions'
import { NotFound } from '#/components/not-found'
import { StatePanel } from '#/components/state-panel'
import { WowheadLink } from '#/components/wowhead-link'
import { m } from '#/paraglide/messages.js'
import { SITE } from '#/lib/seo'
import type { Faction, HouseRuleset, Region } from '#/lib/search'
import { itemName } from '#/lib/wowhead'
import type { HousePrice, ItemResult, RegionCell } from '#/server/types'
import { HouseLink, sortHouses } from './house-prices'
import { hasPrices } from './page-state'

export interface ItemNotFoundProps {
  region: Region
  /** the raw param; anything that is not a valid id gets the generic 404 */
  value: string
  /** the getItem result, when the id was valid */
  result: ItemResult | undefined
}

/** 404 for an item: unknown, or no data on any house we look at (DESIGN §8, itemPageState). */
export function ItemNotFound({ region, value, result }: ItemNotFoundProps) {
  const id = Number(value)
  if (!Number.isInteger(id) || id <= 0 || String(id) !== value) {
    return <NotFound />
  }
  const name = REGION_INFO[region].name
  const item = result?.item
  if (!item) {
    const title = m.item_unknownTitle({ id })
    return (
      <div className="page-wrap py-8">
        <title>{m.item_unknownHeadTitle({ id, site: SITE })}</title>
        <meta name="robots" content="noindex" />
        <StatePanel as="h1" icon="search" title={title}>
          <p>{m.item_unknownBody()}</p>
          <p className="flex flex-wrap gap-3">
            <WowheadLink id={id} />
            <Link
              from="/$region/$ruleset/$faction/items/$itemId"
              to="/$region/$ruleset/$faction/items"
              params={(prev) => ({ ...prev, region })}
              className="underline"
            >
              {m.item_searchItemsLink()}
            </Link>
          </p>
        </StatePanel>
      </div>
    )
  }
  const label = itemName(item.name, item.id)
  return (
    <div className="page-wrap py-8">
      <title>
        {m.item_elsewhereHeadTitle({ name: label, region: name, site: SITE })}
      </title>
      <meta name="robots" content="noindex" />
      <StatePanel
        as="h1"
        icon="search"
        title={m.item_elsewhereTitle({ name: label, region: name })}
      >
        <p>
          <WowheadLink id={item.id} />
        </p>
      </StatePanel>
    </div>
  )
}

export interface NotInHouseProps {
  region: Region
  ruleset: HouseRuleset
  faction: Faction
  item: { id: number; name: string }
  /** every house of the region; the ones with prices get a link */
  houses: HousePrice[]
  /** this house in every region; the other regions with data get a link */
  regions: RegionCell[]
}

/** 200, not 404: the item has prices on other houses of the region, just not this one. */
export function NotInHouse({
  region,
  ruleset,
  faction,
  item,
  houses,
  regions,
}: NotInHouseProps) {
  const name = REGION_INFO[region].name
  const others = sortHouses(
    region,
    houses.filter(
      (h) => hasPrices(h) && !(h.realm === ruleset && h.faction === faction),
    ),
  )
  const elsewhere = regions.filter(
    (r) => r.region !== region && ((r.mv ?? 0) > 0 || r.quantity > 0),
  )
  return (
    <div className="page-wrap py-8">
      <StatePanel
        as="h1"
        icon="search"
        title={m.item_notInHouseTitle({
          name: itemName(item.name, item.id),
          region: name,
          house: houseLabelFor(ruleset, faction),
        })}
      >
        <p>{m.item_notInHouseBody()}</p>
        {others.length > 0 && (
          <p>
            {m.item_notInHouseListLead({ region: name })}{' '}
            {others.map((h, i) => (
              <span key={h.houseId}>
                {i > 0 && m.item_elsewhereListSeparator()}
                <HouseLink
                  region={region}
                  house={h}
                  itemId={item.id}
                  current={false}
                />
              </span>
            ))}
            {m.item_elsewhereListTail()}
          </p>
        )}
        {elsewhere.length > 0 && (
          <p>
            {m.item_elsewhereListLead()}{' '}
            {elsewhere.map((r, i) => (
              <span key={r.region}>
                {i > 0 && m.item_elsewhereListSeparator()}
                <Link
                  to="/$region/$ruleset/$faction/items/$itemId"
                  params={{
                    region: r.region,
                    ruleset,
                    faction,
                    itemId: String(item.id),
                  }}
                  className="underline"
                >
                  {REGION_INFO[r.region].name}
                </Link>
              </span>
            ))}
            {m.item_elsewhereListTail()}
          </p>
        )}
        <p>
          <WowheadLink id={item.id} />
        </p>
      </StatePanel>
    </div>
  )
}
