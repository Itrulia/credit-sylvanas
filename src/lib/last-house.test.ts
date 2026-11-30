// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readLastHouse, rememberHouse, subscribeLastHouse } from './last-house'

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('last house', () => {
  it('remembers the house and tells subscribers once per change', () => {
    const listener = vi.fn()
    const off = subscribeLastHouse(listener)
    expect(readLastHouse()).toBeNull()
    rememberHouse({ region: 'eu', ruleset: 'pvp', faction: 'horde' })
    rememberHouse({ region: 'eu', ruleset: 'pvp', faction: 'horde' })
    expect(readLastHouse()).toEqual({
      region: 'eu',
      ruleset: 'pvp',
      faction: 'horde',
    })
    expect(listener).toHaveBeenCalledTimes(1)
    off()
  })

  it('keeps ruleset and faction when only the region changes', () => {
    rememberHouse({ region: 'eu', ruleset: 'roleplay', faction: 'alliance' })
    rememberHouse({ region: 'us', ruleset: undefined, faction: undefined })
    expect(readLastHouse()).toEqual({
      region: 'us',
      ruleset: 'roleplay',
      faction: 'alliance',
    })
  })

  it('returns the same object until storage changes, for useSyncExternalStore', () => {
    rememberHouse({ region: 'us' })
    expect(readLastHouse()).toBe(readLastHouse())
  })

  it('ignores junk and works without storage', () => {
    localStorage.setItem('last-house', '{"region":"xx"}')
    expect(readLastHouse()).toBeNull()
    localStorage.setItem('last-house', 'not json')
    expect(readLastHouse()).toBeNull()
    localStorage.setItem(
      'last-house',
      '{"region":"eu","ruleset":"rp","faction":"orc"}',
    )
    expect(readLastHouse()).toBeNull()
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(readLastHouse()).toBeNull()
    expect(() => rememberHouse({ region: 'us' })).not.toThrow()
  })
})
