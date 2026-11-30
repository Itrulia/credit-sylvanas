import { describe, expect, it } from 'vitest'
import { HousePage, chooserPath, housePath, legacyHref } from './house'

const house = { region: 'eu', ruleset: 'pvp', faction: 'horde' } as const

describe('house paths', () => {
  it('builds the house URL for each page', () => {
    expect(housePath(house)).toBe('/eu/pvp/horde')
    expect(housePath(house, 'items')).toBe('/eu/pvp/horde/items')
    expect(housePath(house, 'items/12360')).toBe('/eu/pvp/horde/items/12360')
    expect(housePath(house, 'heatmap')).toBe('/eu/pvp/horde/heatmap')
  })

  it('sends the chooser the page to open', () => {
    expect(chooserPath('us')).toBe('/us')
    expect(chooserPath('us', 'items/12360')).toBe('/us?next=items%2F12360')
  })

  it('only allows the house pages as next', () => {
    for (const ok of ['', 'items', 'items/12360', 'heatmap']) {
      expect(HousePage.safeParse(ok).success, ok).toBe(true)
    }
    for (const bad of [
      'realms',
      '/items',
      'items/',
      'items/0',
      'items/12a',
      'items/12360/x',
      '//evil.example',
      'https://evil.example',
      'heatmap?x=1',
    ]) {
      expect(HousePage.safeParse(bad).success, bad).toBe(false)
    }
  })
})

describe('legacyHref', () => {
  it('moves a known realm and faction into the path, keeping other params', () => {
    expect(legacyHref('eu', 'items', '?q=bar&realm=pvp&faction=horde')).toBe(
      '/eu/pvp/horde/items?q=bar',
    )
    expect(legacyHref('us', '', '?realm=roleplay-pvp&faction=alliance')).toBe(
      '/us/roleplay-pvp/alliance',
    )
    expect(
      legacyHref('us', 'items/12360', '?realm=normal&faction=horde&mvRange=7d'),
    ).toBe('/us/normal/horde/items/12360?mvRange=7d')
    expect(
      legacyHref(
        'eu',
        'heatmap',
        '?next=heatmap&realm=pvp&faction=alliance&n=25',
      ),
    ).toBe('/eu/pvp/alliance/heatmap?n=25')
  })

  it('sends everything else to the chooser with the page kept', () => {
    expect(legacyHref('eu', 'items', '?q=bar')).toBe('/eu?next=items')
    expect(legacyHref('eu', 'heatmap', '?realm=pvp')).toBe('/eu?next=heatmap')
    expect(legacyHref('eu', 'items/5', '?realm=nope&faction=horde')).toBe(
      '/eu?next=items%2F5',
    )
    expect(legacyHref('eu', '', '?realm=pvp&faction=orc')).toBe('/eu')
    expect(legacyHref('eu', 'items/abc', '')).toBe('/eu')
  })
})
