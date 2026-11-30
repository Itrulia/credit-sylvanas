import { describe, expect, it } from 'vitest'
import type { RealmConfig } from './realms.ts'
import { REALMS, findRealm, realmsFor } from './realms.ts'

const sample: RealmConfig[] = [
  { region: 'us', slug: 'a', name: 'A', ruleset: 'pvp' },
  { region: 'eu', slug: 'b', name: 'B', ruleset: 'normal' },
]

describe('realms', () => {
  it('lists the four Forever rulesets in each region, as TSM names them', () => {
    for (const region of ['eu', 'us'] as const) {
      expect(realmsFor(region).map((r) => [r.slug, r.ruleset])).toEqual([
        ['pvp', 'pvp'],
        ['normal', 'normal'],
        ['roleplay', 'rp'],
        ['roleplay-pvp', 'rp-pvp'],
      ])
    }
    expect(REALMS).toHaveLength(8)
  })

  it('filters by region and finds by slug', () => {
    expect(realmsFor('us', sample).map((r) => r.slug)).toEqual(['a'])
    expect(findRealm('eu', 'b', sample)?.name).toBe('B')
    expect(findRealm('us', 'b', sample)).toBeUndefined()
  })
})
