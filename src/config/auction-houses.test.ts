import { describe, expect, it } from 'vitest'
import { AUCTION_HOUSES, findHouse } from './auction-houses.ts'

describe('AUCTION_HOUSES', () => {
  it('labels houses by set and skips Blackwater and the empty set 3', () => {
    expect(AUCTION_HOUSES).toHaveLength(8)
    expect(findHouse(119)).toEqual({ id: 119, faction: 'alliance', set: 4 })
    expect(findHouse(113)).toEqual({ id: 113, faction: 'horde', set: 1 })
    expect(findHouse(116)).toBeUndefined()
    expect(findHouse(112)).toBeUndefined()
  })
})
