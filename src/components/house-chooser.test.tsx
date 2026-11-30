// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { rememberHouse } from '#/lib/last-house'
import type { HousePage } from '#/lib/search'
import { HouseChooser } from './house-chooser'

afterEach(() => {
  cleanup()
  localStorage.clear()
})

function renderChooser(next: HousePage, url = '/eu') {
  const root = createRootRoute({ component: Outlet })
  const chooser = createRoute({
    getParentRoute: () => root,
    path: '$region/',
    component: () => <HouseChooser region="eu" next={next} />,
  })
  const house = createRoute({
    getParentRoute: () => root,
    path: '$region/$ruleset/$faction',
    component: Outlet,
  })
  const pages = ['/', 'items', 'items/$itemId', 'heatmap'].map((path) =>
    createRoute({
      getParentRoute: () => house,
      path,
      component: () => <p>house page</p>,
    }),
  )
  const router = createRouter({
    routeTree: root.addChildren([chooser, house.addChildren(pages)]),
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  render(<RouterProvider router={router} />)
  return router
}

it('links to all eight houses, opening the page in next', async () => {
  renderChooser('items/5', '/eu?next=items%2F5')
  const horde = await screen.findByRole('link', { name: 'PvP Horde' })
  expect(horde.getAttribute('href')).toBe('/eu/pvp/horde/items/5')
  expect(
    screen
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'))
      .filter((href) => href?.startsWith('/eu/')),
  ).toHaveLength(8)
})

it('stays on the chooser without a remembered house', async () => {
  const router = renderChooser('')
  await screen.findByRole('link', { name: 'Normal Alliance' })
  expect(router.state.location.pathname).toBe('/eu')
})

it('opens the remembered house and page, replacing the chooser in history', async () => {
  rememberHouse({ region: 'us', ruleset: 'roleplay', faction: 'horde' })
  const router = renderChooser('heatmap', '/eu?next=heatmap')
  await waitFor(() =>
    expect(router.state.location.pathname).toBe('/eu/roleplay/horde/heatmap'),
  )
  expect(router.history.length).toBe(1)
})
