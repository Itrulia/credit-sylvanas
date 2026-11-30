import { m } from '#/paraglide/messages.js'
import { Faction, HouseRuleset } from '#/lib/search'
import { RULESET_SLUGS } from './realms.ts'
import type { RulesetSlug } from './realms.ts'

// Forever has one auction house per ruleset and faction in each region
export const HOUSE_RULESETS = RULESET_SLUGS
export const HOUSE_FACTIONS = ['alliance', 'horde'] as const
export type HouseFaction = (typeof HOUSE_FACTIONS)[number]

export const RULESET_LABEL: Record<RulesetSlug, () => string> = {
  pvp: m.realms_rulesetPvp,
  normal: m.realms_rulesetNormal,
  roleplay: m.realms_rulesetRp,
  'roleplay-pvp': m.realms_rulesetRpPvp,
}

export const FACTION_LABEL: Record<HouseFaction, () => string> = {
  alliance: m.realms_factionAlliance,
  horde: m.realms_factionHorde,
}

/** "PvP Alliance": the name of one auction house within a region. */
export const houseLabel = (ruleset: RulesetSlug, faction: HouseFaction) =>
  m.shell_houseLabel({
    ruleset: RULESET_LABEL[ruleset](),
    faction: FACTION_LABEL[faction](),
  })

/** The label for raw route params; '' when they name no house. */
export function houseLabelFor(ruleset: string, faction: string) {
  const r = HouseRuleset.safeParse(ruleset)
  const f = Faction.safeParse(faction)
  return r.success && f.success ? houseLabel(r.data, f.data) : ''
}
