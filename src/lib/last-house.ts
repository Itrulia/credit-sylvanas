import { z } from 'zod'
import { Faction, HouseRuleset, Region } from '#/lib/search'

// Per-viewer convenience only, never read on the server: the chooser and the
// nav on pages without a house use the house this viewer last opened.
const KEY = 'last-house'
export const LastHouse = z.object({
  region: Region,
  ruleset: HouseRuleset.optional(),
  faction: Faction.optional(),
})
export type LastHouse = z.infer<typeof LastHouse>

const listeners = new Set<() => void>()
// the cache keeps the snapshot stable for useSyncExternalStore
let raw: string | null | undefined
let cached: LastHouse | null = null

function parse(value: string | null): LastHouse | null {
  if (value === null) {
    return null
  }
  try {
    const parsed = LastHouse.safeParse(JSON.parse(value))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export function readLastHouse(): LastHouse | null {
  let next: string | null
  try {
    next = localStorage.getItem(KEY)
  } catch {
    return null
  }
  if (next !== raw) {
    raw = next
    cached = parse(next)
  }
  return cached
}

/** A region alone keeps the remembered ruleset and faction: every region has the same houses. */
export function rememberHouse(house: LastHouse) {
  const merged = { ...readLastHouse(), region: house.region }
  if (house.ruleset && house.faction) {
    merged.ruleset = house.ruleset
    merged.faction = house.faction
  }
  const value = JSON.stringify(merged)
  try {
    if (localStorage.getItem(KEY) === value) {
      return
    }
    localStorage.setItem(KEY, value)
  } catch {
    return
  }
  listeners.forEach((listener) => listener())
}

export function subscribeLastHouse(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
