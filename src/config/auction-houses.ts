/**
 * Forever auction houses from the Blizzard API (ruleset 1 index, the same ids
 * in EU and NA). The ids form five sets of an Alliance, a Horde and a
 * Blackwater (neutral) house, one set per ruleset. The API names neither, so
 * each set was matched to its TSM ruleset file by comparing lowest buyouts
 * (2026-11-30: 27 to 62% of items equal for the matching house, 1 to 4% for
 * the others, in EU and NA). Blackwater houses are left out.
 */
export interface AuctionHouse {
  id: number
  faction: 'alliance' | 'horde'
  /** slug of the ruleset realm in realms.ts and in TSM's file names */
  realm: string
}

// every ruleset lists the same houses with the same data, so one is polled
export const AH_RULESET = 1

const SETS = [
  { realm: 'pvp', alliance: 110, horde: 113 },
  { realm: 'normal', alliance: 111, horde: 114 },
  // set 3 (112, 115) had no listings in EU and NA on 2026-11-30, maybe
  // Hardcore before launch; add it once it has listings and a TSM file
  { realm: 'roleplay', alliance: 119, horde: 120 },
  { realm: 'roleplay-pvp', alliance: 123, horde: 124 },
]

export const AUCTION_HOUSES: readonly AuctionHouse[] = (
  ['alliance', 'horde'] as const
).flatMap((faction) =>
  SETS.map((s) => ({ id: s[faction], faction, realm: s.realm })),
)

export const findHouse = (id: number) => AUCTION_HOUSES.find((h) => h.id === id)

/** The Blizzard house id for a ruleset slug and faction. */
export const houseIdFor = (realm: string, faction: AuctionHouse['faction']) =>
  AUCTION_HOUSES.find((h) => h.realm === realm && h.faction === faction)?.id
