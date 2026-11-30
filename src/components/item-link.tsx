import { useMemo } from 'react'
import { Link, useParams } from '@tanstack/react-router'
import { Faction, HouseRuleset } from '#/lib/search'
import type { Region } from '#/lib/search'
import { iconOnlyTooltip, itemName, tagForWowhead } from '#/lib/wowhead'
import { cn } from '#/lib/utils'

export interface ItemLinkProps {
  id: number
  name: string
  region: Region
  /** the house; defaults to the one in the URL */
  ruleset?: HouseRuleset
  faction?: Faction
  className?: string
  /** per-link override for the Wowhead icon, e.g. 'medium' */
  iconSize?: 'tiny' | 'small' | 'medium' | 'large'
}

/**
 * Internal link to item detail on a house, or through the region's chooser
 * when no house is known. The Wowhead script inserts its icon as the first
 * child of the <a>, so React only ever owns the inner name span.
 */
export function ItemLink({
  id,
  name,
  region,
  ruleset,
  faction,
  className,
  iconSize,
}: ItemLinkProps) {
  const tag = useMemo(() => tagForWowhead(id), [id])
  const params = useParams({ strict: false })
  const r = HouseRuleset.safeParse(ruleset ?? params.ruleset)
  const f = Faction.safeParse(faction ?? params.faction)
  const props = {
    ref: tag,
    'data-item-link': true,
    'data-wh-icon-size': iconSize,
    title: itemName(name, id),
    className: cn(
      'inline-flex max-w-full min-w-0 items-center align-bottom hover:underline',
      className,
    ),
    children: (
      <span ref={iconOnlyTooltip} className="min-w-0 truncate">
        {itemName(name, id)}
      </span>
    ),
  }
  return r.success && f.success ? (
    <Link
      to="/$region/$ruleset/$faction/items/$itemId"
      params={{
        region,
        ruleset: r.data,
        faction: f.data,
        itemId: String(id),
      }}
      {...props}
    />
  ) : (
    <Link
      to="/$region"
      params={{ region }}
      search={{ next: `items/${id}` }}
      {...props}
    />
  )
}
