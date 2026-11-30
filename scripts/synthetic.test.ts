import { describe, expect, it } from 'vitest'
import { houseDays, walkBack } from './synthetic.ts'

const row = {
  itemId: 42,
  mv: 10_000,
  hist: 9_000,
  asp: 9_500,
  saleRate: 0.3,
  spd: 10,
}

describe('walkBack', () => {
  it('is deterministic per region and item', () => {
    expect(walkBack('us', row, 20_000)).toEqual(walkBack('us', row, 20_000))
    expect(walkBack('us', row, 20_000)).not.toEqual(walkBack('eu', row, 20_000))
  })

  it('writes 89 days within +-25% of the real value', () => {
    const days = walkBack('us', row, 20_000)
    expect(days).toHaveLength(89)
    for (const d of days) {
      expect(d.mv).toBeGreaterThanOrEqual(7_500)
      expect(d.mv).toBeLessThanOrEqual(12_500)
      expect(Number.isInteger(d.mv)).toBe(true)
      expect(d.spd).toBeGreaterThanOrEqual(7.5)
      expect(d.spd).toBeLessThanOrEqual(12.5)
    }
  })
})

describe('houseDays', () => {
  it('writes 90 days per house ending on the real day, steady per house and item', () => {
    const days = houseDays('us', 'pvp-alliance', row, 20_000)
    expect(days).toHaveLength(90)
    expect(days[0].day).toBe(20_000 - 89)
    expect(days.at(-1)?.day).toBe(20_000)
    expect(houseDays('us', 'pvp-alliance', row, 20_000)).toEqual(days)
    expect(houseDays('us', 'pvp-horde', row, 20_000)).not.toEqual(days)
  })

  it('keeps every house within +-10% of the region walk, with listings', () => {
    for (const d of houseDays('eu', 'normal-horde', row, 20_000)) {
      expect(d.mv).toBeGreaterThanOrEqual(7_500 * 0.9)
      expect(d.mv).toBeLessThanOrEqual(12_500 * 1.1)
      expect(Number.isInteger(d.mv)).toBe(true)
      expect(d.minBuyout).toBeLessThanOrEqual(d.mv)
      expect(d.quantity).toBeGreaterThan(0)
    }
  })
})
