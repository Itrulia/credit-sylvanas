import { describe, expect, it, vi } from 'vitest'
import { isNotFound, isRedirect } from '@tanstack/react-router'
import { Route as Chooser } from './$region/index'
import { Route as LegacyItems } from './$region/items/index'
import { Route as LegacyItem } from './$region/items/$itemId'
import { Route as LegacyHeatmap } from './$region/heatmap'
import { Route as House } from './$region/$ruleset/$faction'

// route modules import server fns; beforeLoad never touches the D1 binding
vi.mock('cloudflare:workers', () => ({ env: {} }))

type BeforeLoad = (ctx: unknown) => unknown
async function thrown(route: { options: unknown }, ctx: unknown) {
  const beforeLoad = (route.options as { beforeLoad: BeforeLoad }).beforeLoad
  try {
    await beforeLoad(ctx)
  } catch (error) {
    return error
  }
  return undefined
}
const at = (searchStr: string, params: Record<string, string> = {}) => ({
  context: { region: 'eu' },
  location: { searchStr },
  search: Object.fromEntries(new URLSearchParams(searchStr)),
  params: { region: 'eu', ...params },
})
const target = (error: unknown) => {
  if (!isRedirect(error)) {
    throw new Error('expected a redirect')
  }
  return { href: error.options.href, status: error.status }
}

describe('pre-house URLs answer 301', () => {
  it.each([
    [
      LegacyItems,
      '?realm=pvp&faction=horde&q=bar',
      '/eu/pvp/horde/items?q=bar',
    ],
    [LegacyItems, '?q=bar', '/eu?next=items'],
    [
      LegacyHeatmap,
      '?realm=normal&faction=alliance',
      '/eu/normal/alliance/heatmap',
    ],
    [LegacyHeatmap, '', '/eu?next=heatmap'],
    [Chooser, '?realm=pvp&faction=horde', '/eu/pvp/horde'],
  ])('%#: %s', async (route, search, href) => {
    expect(target(await thrown(route, at(search)))).toEqual({
      href,
      status: 301,
    })
  })

  it('keeps the item id', async () => {
    const error = await thrown(
      LegacyItem,
      at('?realm=pvp&faction=horde', { itemId: '12360' }),
    )
    expect(target(error)).toEqual({
      href: '/eu/pvp/horde/items/12360',
      status: 301,
    })
  })

  it('leaves the plain chooser alone', async () => {
    expect(await thrown(Chooser, at('?next=items'))).toBeUndefined()
  })
})

describe('house layout', () => {
  it.each([
    ['rp', 'horde'],
    ['pvp', 'orc'],
  ])('answers 404 for %s/%s, never a redirect', async (ruleset, faction) => {
    const error = await thrown(House, at('', { ruleset, faction }))
    expect(isNotFound(error)).toBe(true)
    expect((error as { data?: unknown }).data).toEqual({
      kind: 'house',
      value: `${ruleset}/${faction}`,
    })
  })
})
