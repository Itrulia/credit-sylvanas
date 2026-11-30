import type { ReactNode } from 'react'
import { REGION_INFO } from '#/config/regions'
import type { GlossaryKey } from '#/components/glossary'
import { GLOSSARY } from '#/components/glossary'
import { Delta } from '#/components/delta'
import { InfoPopover } from '#/components/info-popover'
import { Money } from '#/components/money'
import { m } from '#/paraglide/messages.js'
import { formatInt, formatNumber, formatPct } from '#/lib/format'
import type { Region } from '#/lib/search'
import type { HouseLive, HouseTsm, RegionSales } from '#/server/types'
import { belowTracking } from './page-state'

/** mv/hist outside 0.2–5 gets the Volatile badge (DESIGN §3 outlier rules). */
export const isVolatile = (mv: number, hist: number | null) =>
  hist !== null && hist > 0 && (mv / hist < 0.2 || mv / hist > 5)

function Stat({
  term,
  label,
  children,
}: {
  term?: GlossaryKey
  label?: string
  children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="flex items-center gap-1 text-label">
        {term ? GLOSSARY[term].label : label}
        {term && <InfoPopover term={term} />}
      </dt>
      <dd className="num text-lg">{children}</dd>
    </div>
  )
}

const muted = (text: string) => (
  <span className="text-sm text-muted-foreground">{text}</span>
)

export interface PriceBlockProps {
  tsm: HouseTsm | null
  live: HouseLive | null
  regionSales: RegionSales | null
  region: Region
  /** the house's full name, "NA PvP Alliance" */
  house: string
}

/**
 * This house's TSM market value with the vs 60-day delta, its live Blizzard
 * listing, then the region-wide sales, labelled as such.
 */
export function PriceBlock({
  tsm,
  live,
  regionSales,
  region,
  house,
}: PriceBlockProps) {
  const vsHist = tsm?.hist ? tsm.mv / tsm.hist - 1 : null
  const name = REGION_INFO[region].name
  const sales = regionSales
  const noSales = sales !== null && sales.asp === 0 && sales.spd === 0
  const quantity = live?.quantity ?? 0
  const untracked = belowTracking(
    quantity,
    tsm ? (tsm.minBuyout ?? tsm.mv) : null,
  )
  return (
    <section aria-labelledby="price-heading" className="ledger-rule pb-4">
      <h2 id="price-heading" className="sr-only">
        {m.item_priceHeading()}
      </h2>
      {/* separate lists: a <dl> allows only one wrapping div per dt/dd group */}
      <div className="flex flex-col gap-4">
        {tsm ? (
          <dl className="flex flex-col gap-1">
            <dt className="flex items-center gap-1 text-label">
              {m.shell_glossaryMarketValueLabel()}
              <InfoPopover term="marketValue" />
            </dt>
            <dd className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <Money copper={tsm.mv} className="text-display" />
              <Delta value={vsHist} mode="vsHist" />
              <span className="text-sm text-muted-foreground">
                {m.item_vsHistLabel()}
              </span>
            </dd>
          </dl>
        ) : (
          <div className="rounded-md bg-muted/50 p-3 text-sm">
            <p className="font-semibold">{m.item_noTsmTitle({ house })}</p>
            <p className="text-muted-foreground">{m.item_noTsmBody()}</p>
          </div>
        )}
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {tsm && (
            <>
              <Stat term="historical">
                <Money copper={tsm.hist} />
              </Stat>
              <Stat term="recent">
                <Money copper={tsm.recent} />
              </Stat>
            </>
          )}
          <Stat term="minBuyout">
            {live?.minBuyout ? (
              <Money copper={live.minBuyout} />
            ) : (
              muted(untracked ? m.item_notTracked() : m.item_noListings())
            )}
          </Stat>
          {!untracked && (
            <Stat label={m.item_listedLabel()}>{formatInt(quantity)}</Stat>
          )}
        </dl>
      </div>
      {sales && (
        <section aria-labelledby="sales-heading" className="mt-4">
          <h3 id="sales-heading" className="text-label">
            {m.item_regionSalesHeading({ region: name })}
          </h3>
          <dl className="mt-2 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat term="avgSalePrice">
              {noSales ? (
                <span className="text-sm text-muted-foreground">
                  {m.item_noRecentSales()}
                </span>
              ) : (
                <Money copper={sales.asp} />
              )}
            </Stat>
            <Stat term="soldPerDay">
              {formatNumber(sales.spd, sales.spd < 10 ? 1 : 0)}
            </Stat>
            <Stat term="saleRate">
              {formatPct(sales.saleRate, { sign: false })}
            </Stat>
          </dl>
          <p className="mt-2 text-micro text-muted-foreground">
            {m.item_regionSalesNote({ region: name })}
          </p>
        </section>
      )}
    </section>
  )
}
