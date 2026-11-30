// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  stripSearchParams,
} from '@tanstack/react-router'
import { ITEMS_DEFAULTS, itemsSearch } from '#/lib/search'
import { ContextBar } from './context-bar'
import { RegionNav } from './region-nav'

afterEach(cleanup)

function renderAtHouseItems(url: string) {
  const root = createRootRoute({ component: Outlet })
  const house = createRoute({
    getParentRoute: () => root,
    path: '$region/$ruleset/$faction',
    component: Outlet,
  })
  const items = createRoute({
    getParentRoute: () => house,
    path: 'items',
    validateSearch: itemsSearch,
    search: { middlewares: [stripSearchParams(ITEMS_DEFAULTS)] },
    component: function Items() {
      const { region } = items.useParams()
      return (
        <>
          <RegionNav current={region} />
          <ContextBar
            ruleset="pvp"
            faction="horde"
            updatedAt={null}
            fetchedAt={null}
          />
        </>
      )
    },
  })
  const router = createRouter({
    routeTree: root.addChildren([house.addChildren([items])]),
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  render(<RouterProvider router={router} />)
}

it('switches region keeping the house, the page and q', async () => {
  renderAtHouseItems('/us/pvp/horde/items?q=bar')
  const eu = await screen.findByRole('link', { name: 'EU' })
  expect(eu.getAttribute('href')).toBe('/eu/pvp/horde/items?q=bar')
  expect(
    screen.getByRole('link', { name: 'NA' }).getAttribute('aria-current'),
  ).toBe('page')
  // EU first, then NA, then KR and TW shown but switched off
  const regions = screen.getByRole('navigation', { name: /region/i })
  const names = [...regions.querySelectorAll('li')].map((li) => li.textContent)
  expect(names).toEqual(['EU', 'NA', 'KR', 'TW'])
  for (const name of ['KR', 'TW']) {
    const off = screen.getByRole('link', { name })
    expect(off.getAttribute('href')).toBeNull()
    expect(off.getAttribute('aria-disabled')).toBe('true')
  }
})

it('switches ruleset or faction keeping the region, the page and q', async () => {
  renderAtHouseItems('/us/pvp/horde/items?q=bar')
  const roleplay = await screen.findByRole('link', { name: 'Roleplay' })
  expect(roleplay.getAttribute('href')).toBe('/us/roleplay/horde/items?q=bar')
  expect(
    screen.getByRole('link', { name: 'Alliance' }).getAttribute('href'),
  ).toBe('/us/pvp/alliance/items?q=bar')
  expect(
    screen.getByRole('link', { name: 'PvP' }).getAttribute('aria-current'),
  ).toBe('page')
})
