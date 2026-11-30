import { Faction, HousePage, HouseRuleset } from '#/lib/search'
import type { Region } from '#/lib/search'

export { HousePage }

/** One auction house: Forever has one per region, ruleset and faction. */
export interface House {
  region: Region
  ruleset: HouseRuleset
  faction: Faction
}

/** The URL of a page under a house; page is a validated HousePage. */
export const housePath = (house: House, page: HousePage = '') =>
  `/${house.region}/${house.ruleset}/${house.faction}${page ? `/${page}` : ''}`

/** The region's house chooser, opening `page` once a house is picked. */
export const chooserPath = (region: Region, page: HousePage = '') =>
  page ? `/${region}?${new URLSearchParams({ next: page })}` : `/${region}`

/**
 * Where a pre-house URL (/{region}/items?realm=pvp&faction=horde) moved to:
 * the house when the query names one, otherwise the chooser with the page.
 */
export function legacyHref(region: Region, page: string, searchStr: string) {
  const qs = new URLSearchParams(searchStr)
  const ruleset = HouseRuleset.safeParse(qs.get('realm'))
  const faction = Faction.safeParse(qs.get('faction'))
  const target = HousePage.safeParse(page)
  const next = target.success ? target.data : ''
  qs.delete('realm')
  qs.delete('faction')
  if (ruleset.success && faction.success && target.success) {
    qs.delete('next')
    const rest = qs.toString()
    const path = housePath(
      { region, ruleset: ruleset.data, faction: faction.data },
      next,
    )
    return rest ? `${path}?${rest}` : path
  }
  return chooserPath(region, next)
}
