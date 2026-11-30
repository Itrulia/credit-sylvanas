import { useMemo } from 'react'
import { useNavigate, useParams } from '@tanstack/react-router'
import { houseLabel } from '#/config/houses'
import { REGION_INFO } from '#/config/regions'
import { chooserPath, housePath } from '#/lib/house'
import {
  favouriteItems,
  isFavourite,
  recentItems,
  useSavedItems,
} from '#/lib/saved-items'
import type { SavedItem } from '#/lib/saved-items'
import { itemName } from '#/lib/wowhead'
import { m } from '#/paraglide/messages.js'
import type { Command, DynamicGroup } from '../command-palette/command'
import { searchCommands } from '../command-palette/search-commands'
import { ItemLink } from '../item-link'

type Navigate = ReturnType<typeof useNavigate>

export function savedItemCommand(
  item: SavedItem,
  group: string,
  navigate: Navigate,
): Command {
  const { region, ruleset, faction } = item
  const page = `items/${item.itemId}` as const
  const house = ruleset && faction ? { region, ruleset, faction } : null
  return {
    id: `${group}-${region}-${ruleset ?? ''}-${faction ?? ''}-${item.itemId}`,
    group,
    title: itemName(item.name, item.itemId),
    keywords: [String(item.itemId)],
    section: house
      ? m.palette_savedSection({
          region: REGION_INFO[region].name,
          house: houseLabel(house.ruleset, house.faction),
        })
      : REGION_INFO[region].name,
    // an item link, so Wowhead puts the item's icon in front of the name
    content: (
      <ItemLink
        id={item.itemId}
        name={item.name}
        region={region}
        ruleset={ruleset}
        faction={faction}
        className="min-w-0"
      />
    ),
    // entries saved before houses existed open through the chooser
    perform: () =>
      void navigate({
        href: house ? housePath(house, page) : chooserPath(region, page),
      }),
  }
}

const FAVOURITES_WHILE_EMPTY = 5

/**
 * Recent and a few favourites while the query is empty; once the visitor
 * types, every favourite that fuzzy-matches. The item page you are on is
 * never listed as Recent.
 */
export function useSavedItemGroups(query: string): DynamicGroup[] {
  const navigate = useNavigate()
  const params = useParams({ strict: false })
  const recent = useSavedItems(recentItems)
  const favourites = useSavedItems(favouriteItems)
  const favouriteCommands = useMemo(
    () =>
      favourites.map((item) =>
        savedItemCommand(item, m.palette_groupFavourites(), navigate),
      ),
    [favourites, navigate],
  )
  if (query.trim()) {
    const commands = searchCommands(favouriteCommands, query).map(
      (match) => match.command,
    )
    return [{ id: 'favourites', label: m.palette_groupFavourites(), commands }]
  }
  const shownRecent = recent.filter(
    (item) =>
      item.region !== params.region ||
      item.ruleset !== params.ruleset ||
      item.faction !== params.faction ||
      String(item.itemId) !== params.itemId,
  )
  const shownFavourites = favouriteCommands
    .filter((_, i) => !isFavourite(recent, favourites[i]))
    .slice(0, FAVOURITES_WHILE_EMPTY)
  return [
    {
      id: 'recent',
      label: m.palette_groupRecent(),
      commands: shownRecent.map((item) =>
        savedItemCommand(item, m.palette_groupRecent(), navigate),
      ),
    },
    {
      id: 'favourites',
      label: m.palette_groupFavourites(),
      commands: shownFavourites,
    },
  ]
}
