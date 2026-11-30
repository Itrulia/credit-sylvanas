import { describe, expect, it } from 'vitest'
import { AUCTION_HOUSES, findHouse, houseIdFor } from './auction-houses.ts'

describe('AUCTION_HOUSES', () => {
  it('maps each house to its ruleset realm and skips Blackwater and set 3', () => {
    expect(AUCTION_HOUSES).toHaveLength(8)
    expect(findHouse(119)).toEqual({
      id: 119,
      faction: 'alliance',
      realm: 'roleplay',
    })
    expect(findHouse(113)).toEqual({ id: 113, faction: 'horde', realm: 'pvp' })
    expect(findHouse(124)).toEqual({
      id: 124,
      faction: 'horde',
      realm: 'roleplay-pvp',
    })
    expect(findHouse(116)).toBeUndefined()
    expect(findHouse(112)).toBeUndefined()
  })
})

describe('houseIdFor', () => {
  it('finds the Blizzard house for a ruleset and faction', () => {
    expect(houseIdFor('normal', 'horde')).toBe(114)
    expect(houseIdFor('roleplay', 'alliance')).toBe(119)
  })
})
