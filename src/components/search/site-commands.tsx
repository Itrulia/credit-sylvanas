import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { useNavigate, useParams } from '@tanstack/react-router'
import { REGIONS, REGION_INFO, isRegion } from '#/config/regions'
import { HOUSE_FACTIONS, HOUSE_RULESETS, houseLabel } from '#/config/houses'
import { m } from '#/paraglide/messages.js'
import { chooserPath, housePath } from '#/lib/house'
import type { House } from '#/lib/house'
import {
  readLastHouse,
  rememberHouse,
  subscribeLastHouse,
} from '#/lib/last-house'
import { Faction, HouseRuleset } from '#/lib/search'
import type { HousePage, Region } from '#/lib/search'
import type { Command } from '../command-palette/command'
import { Icon } from '../icon'

/** The region in the URL, or null on / and /about. */
export function useCurrentRegion(): Region | null {
  const { region } = useParams({ strict: false })
  return region && isRegion(region) ? region : null
}

/** The house in the URL, or null off house pages. */
export function useCurrentHouse(): House | null {
  const params = useParams({ strict: false })
  const region = useCurrentRegion()
  const ruleset = HouseRuleset.safeParse(params.ruleset)
  const faction = Faction.safeParse(params.faction)
  return region && ruleset.success && faction.success
    ? { region, ruleset: ruleset.data, faction: faction.data }
    : null
}

// the server snapshot is null, so hydration renders the defaults first
const useLastHouse = () =>
  useSyncExternalStore(subscribeLastHouse, readLastHouse, () => null)

/**
 * The URL region, else the last one this viewer opened, else US. Pages
 * without a region (/, /about, a 404) use it for nav and palette.
 */
export function useRegion(): Region {
  const current = useCurrentRegion()
  const last = useLastHouse()
  return current ?? last?.region ?? 'us'
}

/**
 * The URL house, else the remembered ruleset and faction in the region from
 * useRegion, else null (links then go to the chooser). Remembers what the
 * URL shows.
 */
export function useHouse(): House | null {
  const current = useCurrentHouse()
  const currentRegion = useCurrentRegion()
  const region = useRegion()
  const last = useLastHouse()
  const { ruleset, faction } = current ?? {}
  useEffect(() => {
    if (currentRegion) {
      rememberHouse({ region: currentRegion, ruleset, faction })
    }
  }, [currentRegion, ruleset, faction])
  if (current) {
    return current
  }
  return last?.ruleset && last.faction
    ? { region, ruleset: last.ruleset, faction: last.faction }
    : null
}

/** The page on the house, or the chooser that opens it once a house is picked. */
export const houseOrChooser = (
  house: House | null,
  region: Region,
  page: HousePage = '',
) => (house ? housePath(house, page) : chooserPath(region, page))

const PAGES = [
  {
    id: 'market',
    title: m.palette_navMarket,
    page: '',
    keywords: m.palette_navMarketKeywords,
  },
  {
    id: 'items',
    title: m.palette_navItems,
    page: 'items',
    keywords: m.palette_navItemsKeywords,
  },
  {
    id: 'heatmaps',
    title: m.palette_navHeatmaps,
    page: 'heatmap',
    keywords: m.palette_navHeatmapsKeywords,
  },
] as const

// params updaters below get loose types: the palette sits above every route
type LooseParams = Record<string, string>
type LooseSearch = Record<string, unknown>

/** Navigate, Region and House. */
export function useSiteCommands(): Command[] {
  const navigate = useNavigate()
  const current = useCurrentRegion()
  const onHouse = useCurrentHouse() !== null
  const region = useRegion()
  const house = useHouse()

  return useMemo(() => {
    const chevron = <Icon name="chevron_right" />

    const pages: Command[] = PAGES.map((page) => ({
      id: `nav-${page.id}`,
      group: m.palette_groupNavigate(),
      title: page.title(),
      keywords: page.keywords().split(' '),
      icon: chevron,
      perform: () =>
        void navigate({ href: houseOrChooser(house, region, page.page) }),
    }))
    pages.push(
      {
        id: 'nav-realms',
        group: m.palette_groupNavigate(),
        title: m.palette_navRealms(),
        icon: chevron,
        perform: () =>
          void navigate({ to: '/$region/realms', params: { region } }),
      },
      {
        id: 'nav-about',
        group: m.palette_groupNavigate(),
        title: m.palette_navAbout(),
        keywords: m.palette_navAboutKeywords().split(' '),
        icon: chevron,
        perform: () => void navigate({ to: '/about' }),
      },
    )

    const regions: Command[] = REGIONS.map((code) => ({
      id: `region-${code}`,
      group: m.palette_groupRegion(),
      title: m.palette_switchRegion({ region: REGION_INFO[code].name }),
      keywords: [REGION_INFO[code].fullName],
      perform: () =>
        void (current
          ? // same rules as the region links: keep house, page and search
            navigate({
              to: '.',
              params: (prev: LooseParams) => ({ ...prev, region: code }),
              search: (prev: LooseSearch) => prev,
            })
          : navigate({
              href: houseOrChooser(house && { ...house, region: code }, code),
            })),
    }))

    const houses: Command[] = HOUSE_RULESETS.flatMap((ruleset) =>
      HOUSE_FACTIONS.map((faction) => ({
        id: `house-${ruleset}-${faction}`,
        group: m.palette_groupHouse(),
        title: houseLabel(ruleset, faction),
        keywords: [ruleset],
        perform: () =>
          void (onHouse
            ? navigate({
                to: '.',
                params: (prev: LooseParams) => ({ ...prev, ruleset, faction }),
                search: (prev: LooseSearch) => prev,
              })
            : navigate({ href: housePath({ region, ruleset, faction }) })),
      })),
    )

    return [...pages, ...regions, ...houses]
  }, [current, house, navigate, onHouse, region])
}
