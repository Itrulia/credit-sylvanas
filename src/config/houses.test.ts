import { describe, expect, it } from 'vitest'
import { HOUSE_RULESETS, houseLabel } from './houses'
import { realmsFor } from './realms'

describe('houses', () => {
  it('has a ruleset for every TSM ruleset file', () => {
    expect([...HOUSE_RULESETS].sort()).toEqual(
      realmsFor('eu')
        .map((r) => r.slug)
        .sort(),
    )
  })

  it('labels a house by ruleset and faction', () => {
    expect(houseLabel('pvp', 'alliance')).toBe('PvP Alliance')
    expect(houseLabel('roleplay-pvp', 'horde')).toBe('Roleplay PvP Horde')
  })
})
