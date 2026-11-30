import type { RegionCode } from './regions.ts'

export type Ruleset = 'normal' | 'pvp' | 'rp' | 'rp-pvp'

/** TSM's ruleset file names, also the ruleset segment of house URLs. */
export const RULESET_SLUGS = [
  'pvp',
  'normal',
  'roleplay',
  'roleplay-pvp',
] as const
export type RulesetSlug = (typeof RULESET_SLUGS)[number]

export interface RealmConfig {
  region: RegionCode
  slug: string
  name: string
  ruleset: Ruleset
}

// Forever has one auction house per ruleset and faction, and TSM names its
// realm files after the ruleset (forever/{region}/realm/pvp-alliance/...).
// Matched against the Blizzard auction houses on 2026-11-30, see
// auction-houses.ts. Each entry ingests both factions.
const FOREVER: readonly Omit<RealmConfig, 'region'>[] = [
  { slug: 'pvp', name: 'PvP', ruleset: 'pvp' },
  { slug: 'normal', name: 'Normal', ruleset: 'normal' },
  { slug: 'roleplay', name: 'Roleplay', ruleset: 'rp' },
  { slug: 'roleplay-pvp', name: 'Roleplay PvP', ruleset: 'rp-pvp' },
]

export const REALMS: readonly RealmConfig[] = (['eu', 'us'] as const).flatMap(
  (region) => FOREVER.map((r) => ({ region, ...r })),
)

export const realmsFor = (
  region: RegionCode,
  realms: readonly RealmConfig[] = REALMS,
) => realms.filter((r) => r.region === region)

export const findRealm = (
  region: RegionCode,
  slug: string,
  realms: readonly RealmConfig[] = REALMS,
) => realms.find((r) => r.region === region && r.slug === slug)
