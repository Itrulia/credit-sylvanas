import type { HousePrice, ItemResult } from '#/server/types'

/** A house has the item when TSM scanned it or Blizzard lists it right now. */
export const hasPrices = (h: HousePrice) => h.mv !== null || h.quantity > 0

/**
 * Ingest skips Blizzard listings under 1s, so with nothing stored and a TSM
 * price under 1s the house may well list it: "not tracked", never "no listings".
 */
export const belowTracking = (quantity: number, tsmPrice: number | null) =>
  quantity === 0 && tsmPrice !== null && tsmPrice < 100

export type ItemPageState = 'listed' | 'notInHouse' | 'notFound'

/** The house has the item when TSM scanned it there or Blizzard lists it now. */
export const inHouse = (r: ItemResult) =>
  r.tsm !== null || (r.live !== null && r.live.quantity > 0)

/**
 * 404 only for an unknown id or an item with no data anywhere we look: every
 * house of this region and this house in every region (DESIGN §12).
 * shortcut: other houses of other regions are not checked (getItem does not
 * return them); return them if such items 404 in practice.
 */
export function itemPageState(r: ItemResult): ItemPageState {
  if (!r.item) {
    return 'notFound'
  }
  if (inHouse(r)) {
    return 'listed'
  }
  const elsewhere =
    r.houses.some(hasPrices) ||
    r.regions.some((c) => c.mv !== null || c.quantity > 0)
  return elsewhere ? 'notInHouse' : 'notFound'
}
