import { Link } from '@tanstack/react-router'
import { REGION_INFO } from '#/config/regions'
import { NotFound } from '#/components/not-found'
import { StatePanel } from '#/components/state-panel'
import { WowheadLink } from '#/components/wowhead-link'
import { m } from '#/paraglide/messages.js'
import { SITE } from '#/lib/seo'
import type { Region } from '#/lib/search'
import { itemName } from '#/lib/wowhead'
import type { ItemResult } from '#/server/types'

export interface ItemNotFoundProps {
  region: Region
  /** the raw param; anything that is not a valid id gets the generic 404 */
  value: string
  /** the getItem result, when the id was valid */
  result: ItemResult | undefined
}

/** 404 for an item: listed elsewhere, or unknown everywhere (DESIGN §8). */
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
  const elsewhere = result.regions.filter(
    (r) => r.region !== region && r.mv !== null && r.mv > 0,
  )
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
        {elsewhere.length > 0 && (
          <p>
            {m.item_elsewhereListLead()}{' '}
            {elsewhere.map((r, i) => (
              <span key={r.region}>
                {i > 0 && m.item_elsewhereListSeparator()}
                <Link
                  from="/$region/$ruleset/$faction/items/$itemId"
                  to="/$region/$ruleset/$faction/items/$itemId"
                  params={(prev) => ({
                    ...prev,
                    region: r.region,
                    itemId: String(item.id),
                  })}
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
