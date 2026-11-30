import { Link } from '@tanstack/react-router'
import { REGION_INFO } from '#/config/regions'
import { Delta } from '#/components/delta'
import { InfoPopover } from '#/components/info-popover'
import { Money } from '#/components/money'
import { formatInt } from '#/lib/format'
import type { Region } from '#/lib/search'
import { cn } from '#/lib/utils'
import { m } from '#/paraglide/messages.js'
import type { RegionCell } from '#/server/types'

/** This house (same ruleset and faction) in every region: market value and index vs their median. */
export function RegionStrip({
  itemId,
  region,
  house,
  regions,
}: {
  itemId: number
  region: Region
  /** "PvP Alliance", without the region */
  house: string
  regions: RegionCell[]
}) {
  return (
    <section
      aria-labelledby="regions-heading"
      className="rounded-md border p-4"
    >
      <h2
        id="regions-heading"
        className="mb-2 flex items-center gap-1 text-label"
      >
        {m.item_regionsHeading({ house })}
        <InfoPopover term="index" />
      </h2>
      <table className="w-full text-sm">
        <caption className="sr-only">
          {m.item_regionsCaption({ house })}
        </caption>
        <thead className="sr-only">
          <tr>
            <th scope="col">{m.item_regionColumn()}</th>
            <th scope="col">{m.shell_glossaryMarketValueLabel()}</th>
            <th scope="col">{m.item_vsOtherRegionsColumn()}</th>
          </tr>
        </thead>
        <tbody>
          {regions.map((r) => {
            const current = r.region === region
            const name = REGION_INFO[r.region].name
            return (
              <tr
                key={r.region}
                className={cn(
                  'border-b last:border-0',
                  current && 'font-semibold',
                )}
              >
                <th scope="row" className="py-2 text-left font-[inherit]">
                  {/* no link where the item is missing: that page is a 404 */}
                  {current || r.mv !== null || r.quantity > 0 ? (
                    <Link
                      from="/$region/$ruleset/$faction/items/$itemId"
                      to="/$region/$ruleset/$faction/items/$itemId"
                      params={(prev) => ({
                        ...prev,
                        region: r.region,
                        itemId: String(itemId),
                      })}
                      search={(prev: Record<string, unknown>) => prev}
                      aria-current={current ? 'page' : undefined}
                      className="inline-flex min-h-6 min-w-11 items-center underline pointer-coarse:min-h-11"
                    >
                      {name}
                    </Link>
                  ) : (
                    name
                  )}
                </th>
                <td className="py-2 text-right">
                  {r.mv === null && r.quantity > 0 ? (
                    <span className="text-muted-foreground">
                      {m.item_regionsListed({ n: formatInt(r.quantity) })}
                    </span>
                  ) : (
                    <Money
                      copper={r.mv}
                      variant="compact"
                      reason={m.item_notListedReason({ region: name })}
                    />
                  )}
                </td>
                <td className="py-2 pl-3 text-right">
                  <Delta
                    value={r.index}
                    mode="vsMedian"
                    reason={
                      r.mv === null
                        ? m.shell_noData()
                        : m.item_regionsNoCompare()
                    }
                  />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </section>
  )
}
