/**
 * Forever auction houses from the Blizzard API (ruleset 1 index, checked
 * 2026-11-30, the same ids in EU and NA). The ids form five sets of an
 * Alliance, a Horde and a Blackwater (neutral) house; the API names no realms,
 * so houses are labelled by set. Blackwater houses are left out.
 */
export interface AuctionHouse {
  id: number
  faction: 'alliance' | 'horde'
  /** set number, 1 to 5, in id order */
  set: number
}

// every ruleset lists the same houses with the same data, so one is polled
export const AH_RULESET = 1

const SETS = [
  { set: 1, alliance: 110, horde: 113, active: true },
  { set: 2, alliance: 111, horde: 114, active: true },
  // answers without listings in EU and NA (2026-11-30), maybe a ruleset
  // that has not opened yet; set active when it has listings
  { set: 3, alliance: 112, horde: 115, active: false },
  { set: 4, alliance: 119, horde: 120, active: true },
  { set: 5, alliance: 123, horde: 124, active: true },
]

export const AUCTION_HOUSES: readonly AuctionHouse[] = (
  ['alliance', 'horde'] as const
).flatMap((faction) =>
  SETS.filter((s) => s.active).map((s) => ({
    id: s[faction],
    faction,
    set: s.set,
  })),
)

export const findHouse = (id: number) => AUCTION_HOUSES.find((h) => h.id === id)
