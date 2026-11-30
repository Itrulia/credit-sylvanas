import { Link } from '@tanstack/react-router'
import { houseLabel } from '#/config/houses'
import { realmsFor } from '#/config/realms'
import { DateTime } from '#/components/freshness'
import { Money } from '#/components/money'
import { formatInt } from '#/lib/format'
import { HouseRuleset } from '#/lib/search'
import type { Faction, Region } from '#/lib/search'
import { cn } from '#/lib/utils'
import { m } from '#/paraglide/messages.js'
import type { HousePrice } from '#/server/types'
import { belowTracking } from './page-state'

/** In realms.ts order, Alliance before Horde within a ruleset. */
export function sortHouses(region: Region, houses: readonly HousePrice[]) {
  const order = realmsFor(region).map((r) => r.slug)
  return [...houses].sort(
    (a, b) =>
      order.indexOf(a.realm) - order.indexOf(b.realm) ||
      a.faction.localeCompare(b.faction),
  )
}

/** The name and item page link of a house row; '' for a slug no route knows. */
export function HouseLink({
  region,
  house,
  itemId,
  current,
}: {
  region: Region
  house: HousePrice
  itemId: number
  current: boolean
}) {
  const ruleset = HouseRuleset.safeParse(house.realm)
  if (!ruleset.success) {
    return house.realm
  }
  return (
    <Link
      to="/$region/$ruleset/$faction/items/$itemId"
      params={{
        region,
        ruleset: ruleset.data,
        faction: house.faction,
        itemId: String(itemId),
      }}
      aria-current={current ? 'page' : undefined}
      className="underline"
    >
      {houseLabel(ruleset.data, house.faction)}
    </Link>
  )
}

/** Every auction house of the region, the current one marked, each linking to its item page. */
export function HousePrices({
  region,
  ruleset,
  faction,
  itemId,
  houses,
}: {
  region: Region
  ruleset: string
  faction: Faction
  itemId: number
  houses: HousePrice[]
}) {
  if (houses.length === 0) {
    return null
  }
  const rows = sortHouses(region, houses)
  return (
    <section aria-labelledby="houses-heading" className="mt-8">
      <h2 id="houses-heading" className="text-title">
        {m.item_housesHeading()}
      </h2>
      <div className="relative mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">{m.item_housesCaption()}</caption>
          <thead className="ledger-rule">
            <tr>
              <th scope="col" className="py-1 text-left">
                {m.item_houseColumn()}
              </th>
              <th scope="col" className="py-1 text-right">
                {m.shell_glossaryMarketValueLabel()}
              </th>
              <th scope="col" className="py-1 text-right">
                {m.shell_glossaryMinBuyoutLabel()}
              </th>
              <th scope="col" className="py-1 text-right">
                {m.item_housesQuantityColumn()}
              </th>
              <th scope="col" className="py-1 text-right">
                {m.item_housesUpdatedColumn()}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((h) => {
              const current = h.realm === ruleset && h.faction === faction
              const untracked = belowTracking(h.quantity, h.mv)
              return (
                <tr
                  key={h.houseId}
                  className={cn('border-b', current && 'bg-muted/50')}
                >
                  <th
                    scope="row"
                    className={cn(
                      'py-2 text-left',
                      current ? 'font-semibold' : 'font-normal',
                    )}
                  >
                    <HouseLink
                      region={region}
                      house={h}
                      itemId={itemId}
                      current={current}
                    />
                    {current && (
                      <span className="ml-1 text-muted-foreground">
                        {m.item_thisHouse()}
                      </span>
                    )}
                  </th>
                  <td className="py-2 text-right">
                    <Money copper={h.mv} />
                  </td>
                  <td className="py-2 text-right">
                    {h.minBuyout === null ? (
                      <span className="text-muted-foreground">
                        {untracked ? m.item_notTracked() : m.item_noListings()}
                      </span>
                    ) : (
                      <Money copper={h.minBuyout} />
                    )}
                  </td>
                  <td className="py-2 text-right">
                    {!untracked && formatInt(h.quantity)}
                  </td>
                  <td className="py-2 text-right text-muted-foreground">
                    {h.snapshotAt !== null && <DateTime unix={h.snapshotAt} />}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-micro text-muted-foreground">
        {m.item_housesNote()}
      </p>
    </section>
  )
}
