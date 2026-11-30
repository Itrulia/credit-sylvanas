import { findRealm, realmsFor } from '#/config/realms'
import { DateTime } from '#/components/freshness'
import { Money } from '#/components/money'
import { formatInt } from '#/lib/format'
import type { Region } from '#/lib/search'
import { m } from '#/paraglide/messages.js'
import type { HousePrice } from '#/server/types'

const FACTION = {
  alliance: m.realms_factionAlliance,
  horde: m.realms_factionHorde,
}

/** Live listings per Blizzard auction house; absent before the first snapshot. */
export function HousePrices({
  region,
  houses,
}: {
  region: Region
  houses: HousePrice[]
}) {
  if (houses.length === 0) {
    return null
  }
  // in realms.ts order, Alliance before Horde within a ruleset
  const order = realmsFor(region).map((r) => r.slug)
  const rows = [...houses].sort(
    (a, b) =>
      order.indexOf(a.realm) - order.indexOf(b.realm) ||
      a.faction.localeCompare(b.faction),
  )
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
              <th scope="col" className="py-1 text-left">
                {m.shell_factionLabel()}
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
            {rows.map((h) => (
              <tr key={h.houseId} className="border-b">
                <th scope="row" className="py-2 text-left font-normal">
                  {findRealm(region, h.realm)?.name ?? h.realm}
                </th>
                <td className="py-2">{FACTION[h.faction]()}</td>
                <td className="py-2 text-right">
                  <Money copper={h.mv} />
                </td>
                <td className="py-2 text-right">
                  {h.minBuyout === null ? (
                    <span className="text-muted-foreground">
                      {m.item_noListings()}
                    </span>
                  ) : (
                    <Money copper={h.minBuyout} />
                  )}
                </td>
                <td className="py-2 text-right">{formatInt(h.quantity)}</td>
                <td className="py-2 text-right text-muted-foreground">
                  {h.snapshotAt !== null && <DateTime unix={h.snapshotAt} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-micro text-muted-foreground">
        {m.item_housesNote()}
      </p>
    </section>
  )
}
