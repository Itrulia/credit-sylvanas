// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import {
  QueryClient,
  QueryClientProvider,
  queryOptions,
} from '@tanstack/react-query'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  stripSearchParams,
} from '@tanstack/react-router'
import { HotkeyManager } from '@tanstack/react-hotkeys'
import { CommandPaletteTrigger } from '#/components/command-palette/command-palette-trigger'
import {
  ITEMS_DEFAULTS,
  ITEM_DEFAULTS,
  chooserSearch,
  itemSearch,
  itemsSearch,
} from '#/lib/search'
import type { SearchRow } from '#/server/types'
import { SitePalette } from './site-palette'

const search =
  vi.fn<(input: { region: string; q: string }) => Promise<SearchRow[]>>()

vi.mock('#/server/fns/items', () => ({
  searchItemsQuery: (input: { region: string; q: string }) =>
    queryOptions({
      queryKey: ['searchItems', input],
      queryFn: () => search(input),
    }),
}))

const ARCANITE: SearchRow = {
  id: 12360,
  name: 'Arcanite Bar',
  mv: 1_234_567,
  spd: 12.5,
}

function setup(url: string) {
  const root = createRootRoute({
    component: () => (
      <SitePalette>
        <CommandPaletteTrigger />
        <Outlet />
      </SitePalette>
    ),
  })
  const page = (path: string) =>
    createRoute({ getParentRoute: () => root, path, component: () => null })
  const region = createRoute({
    getParentRoute: () => root,
    path: '$region',
    component: Outlet,
  })
  const chooser = createRoute({
    getParentRoute: () => region,
    path: '/',
    validateSearch: chooserSearch,
    component: () => null,
  })
  const realms = createRoute({
    getParentRoute: () => region,
    path: 'realms',
    component: () => null,
  })
  const house = createRoute({
    getParentRoute: () => region,
    path: '$ruleset/$faction',
    component: Outlet,
  })
  const child = (path: string) =>
    createRoute({ getParentRoute: () => house, path, component: () => null })
  // same search handling as the real routes
  const items = createRoute({
    getParentRoute: () => house,
    path: 'items',
    validateSearch: itemsSearch,
    search: { middlewares: [stripSearchParams(ITEMS_DEFAULTS)] },
    component: () => null,
  })
  const item = createRoute({
    getParentRoute: () => house,
    path: 'items/$itemId',
    validateSearch: itemSearch,
    search: { middlewares: [stripSearchParams(ITEM_DEFAULTS)] },
    component: () => null,
  })
  const router = createRouter({
    routeTree: root.addChildren([
      page('/'),
      page('about'),
      region.addChildren([
        chooser,
        realms,
        house.addChildren([child('/'), items, item, child('heatmap')]),
      ]),
    ]),
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return router
}

const location = (router: ReturnType<typeof setup>) =>
  router.state.location.pathname + router.state.location.searchStr

// a saved item on a house, as the item page stores it
const h = <T extends object>(item: T, faction = 'horde') => ({
  ...item,
  ruleset: 'pvp',
  faction,
})

async function openPalette() {
  fireEvent.click(
    await screen.findByRole('button', { name: /search or jump to/i }),
  )
  return screen.findByRole('combobox')
}
const type = (value: string) =>
  fireEvent.change(screen.getByRole('combobox'), { target: { value } })
const press = (key: string) =>
  fireEvent.keyDown(screen.getByRole('combobox'), { key })
const selected = () =>
  screen
    .getAllByRole('option')
    .find((row) => row.getAttribute('aria-selected') === 'true')?.textContent

beforeEach(() => {
  HotkeyManager.resetInstance()
  search.mockReset()
})

afterEach(() => {
  cleanup()
  HotkeyManager.resetInstance()
  // the remembered house would steer the next test
  localStorage.clear()
})

describe('site commands', () => {
  it('lists Navigate, Region and Auction house groups', async () => {
    setup('/us')
    await openPalette()
    const groups = screen
      .getAllByRole('group')
      .map(
        (g) =>
          document.getElementById(g.getAttribute('aria-labelledby')!)
            ?.textContent,
      )
    expect(groups).toEqual(['Navigate', 'Region', 'Auction house'])
    expect(screen.getByRole('option', { name: /^realms$/i })).toBeTruthy()
    expect(screen.getByRole('option', { name: 'About' })).toBeTruthy()
  })

  it('navigates to a page in the current house', async () => {
    const router = setup('/eu/pvp/horde')
    await openPalette()
    type('heatmaps')
    press('Enter')
    await waitFor(() => expect(location(router)).toBe('/eu/pvp/horde/heatmap'))
  })

  it('goes through the chooser when no house is known', async () => {
    const router = setup('/eu/realms')
    await openPalette()
    type('heatmaps')
    press('Enter')
    await waitFor(() => expect(router.state.location.pathname).toBe('/eu'))
    expect(router.state.location.search).toEqual({ next: 'heatmap' })
  })

  it('switches region keeping the house, the page and its search', async () => {
    const router = setup('/us/pvp/horde/items?q=bar')
    await openPalette()
    type('switch to eu')
    press('Enter')
    await waitFor(() =>
      expect(location(router)).toBe('/eu/pvp/horde/items?q=bar'),
    )
  })

  it('keeps the item when switching region on item detail', async () => {
    const router = setup('/us/pvp/horde/items/12360?mvRange=7d')
    await openPalette()
    type('switch to eu')
    press('Enter')
    await waitFor(() =>
      expect(location(router)).toBe('/eu/pvp/horde/items/12360?mvRange=7d'),
    )
  })

  it('switches house keeping the region, the page and its search', async () => {
    const router = setup('/us/pvp/horde/items?q=bar')
    await openPalette()
    type('roleplay alliance')
    press('Enter')
    await waitFor(() =>
      expect(location(router)).toBe('/us/roleplay/alliance/items?q=bar'),
    )
  })

  it('goes to the region market from the landing page', async () => {
    const router = setup('/')
    await openPalette()
    type('switch to eu')
    press('Enter')
    await waitFor(() => expect(location(router)).toBe('/eu'))
  })

  it('returns focus to the trigger on Escape', async () => {
    setup('/us')
    const trigger = await screen.findByRole('button', {
      name: /search or jump to/i,
    })
    trigger.focus()
    fireEvent.click(trigger)
    const input = await screen.findByRole('combobox')
    fireEvent.keyDown(input, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // Radix restores focus on a timeout after unmount
    await waitFor(() => expect(document.activeElement).toBe(trigger))
  })
})

describe('item search group', () => {
  it('sends one request per settled query and navigates to the item on Enter', async () => {
    search.mockResolvedValue([ARCANITE])
    const router = setup('/eu/pvp/horde')
    await openPalette()
    type('a')
    type('ar')
    type('arc')
    expect(
      await screen.findByRole('option', { name: /arcanite bar/i }),
    ).toBeTruthy()
    expect(search).toHaveBeenCalledTimes(1)
    expect(search).toHaveBeenCalledWith({ region: 'eu', q: 'arc' })
    press('End')
    expect(selected()).toMatch(/Arcanite Bar/)
    press('Enter')
    await waitFor(() =>
      expect(location(router)).toBe('/eu/pvp/horde/items/12360'),
    )
  })

  it('shows price and sold per day on each row', async () => {
    search.mockResolvedValue([ARCANITE])
    setup('/us')
    await openPalette()
    type('arcanite')
    const row = await screen.findByRole('option', { name: /arcanite bar/i })
    expect(row.textContent).toContain('12.5 sold/day')
    expect(row.querySelector('data')?.getAttribute('value')).toBe('1234567')
  })

  it('does not search below two characters and defaults to US off a region', async () => {
    search.mockResolvedValue([])
    setup('/')
    await openPalette()
    type('a')
    await act(() => new Promise((r) => setTimeout(r, 300)))
    expect(search).not.toHaveBeenCalled()
    type('ab')
    await screen.findByText(/No item matches "ab" in NA/)
    expect(search).toHaveBeenCalledWith({ region: 'us', q: 'ab' })
  })

  it('caps the query at the 64 characters the server fn accepts', async () => {
    search.mockResolvedValue([])
    setup('/us')
    await openPalette()
    type('a'.repeat(80))
    await waitFor(() =>
      expect(search).toHaveBeenCalledWith({ region: 'us', q: 'a'.repeat(64) }),
    )
  })

  it('shows Searching while pending', async () => {
    search.mockReturnValue(new Promise(() => undefined))
    setup('/us')
    await openPalette()
    type('arc')
    expect(await screen.findByText('Searching…')).toBeTruthy()
  })

  it('offers the items page when nothing matches', async () => {
    search.mockResolvedValue([])
    const router = setup('/us/pvp/horde')
    await openPalette()
    type('zzzz')
    await screen.findByText(/No item matches "zzzz" in NA/)
    press('End')
    expect(selected()).toMatch(/Search all items/)
    press('Enter')
    await waitFor(() =>
      expect(location(router)).toBe('/us/pvp/horde/items?q=zzzz'),
    )
  })

  it('reports a failed search inside the group only', async () => {
    search.mockRejectedValue(new Error('boom'))
    setup('/us')
    await openPalette()
    type('arc')
    expect(await screen.findByText('Item search failed')).toBeTruthy()
    expect(screen.getByRole('combobox')).toBeTruthy()
  })
})

describe('saved items', () => {
  const groupLabels = () =>
    screen
      .getAllByRole('group')
      .map(
        (g) =>
          document.getElementById(g.getAttribute('aria-labelledby')!)
            ?.textContent,
      )

  afterEach(() => localStorage.clear())

  it('lists recently viewed items first while the query is empty', async () => {
    localStorage.setItem(
      'recent-items',
      JSON.stringify([
        {
          region: 'eu',
          ruleset: 'pvp',
          faction: 'horde',
          itemId: 12360,
          name: 'Arcanite Bar',
        },
        // saved before houses: opens through the chooser
        { region: 'us', itemId: 2, name: '' },
      ]),
    )
    const router = setup('/us')
    await openPalette()
    expect(groupLabels()).toEqual([
      'Recent',
      'Navigate',
      'Region',
      'Auction house',
    ])
    expect(
      within(screen.getByRole('option', { name: /Item #2/ }))
        .getByRole('link')
        .getAttribute('href'),
    ).toBe('/us?next=items%2F2')
    expect(selected()).toMatch(/Arcanite Bar/)
    // an item link, so Wowhead puts the item's icon in front of the name
    const link = within(
      screen.getByRole('option', { name: /Arcanite Bar/ }),
    ).getByRole('link', { name: 'Arcanite Bar' })
    expect(link.getAttribute('href')).toBe('/eu/pvp/horde/items/12360')
    expect(link.getAttribute('data-wowhead')).toBe('item=12360&domain=forever')
    press('Enter')
    await waitFor(() =>
      expect(location(router)).toBe('/eu/pvp/horde/items/12360'),
    )
  })

  it('hides Recent once the visitor types', async () => {
    search.mockResolvedValue([])
    localStorage.setItem(
      'recent-items',
      JSON.stringify([{ region: 'eu', itemId: 12360, name: 'Arcanite Bar' }]),
    )
    setup('/us')
    await openPalette()
    type('arc')
    expect(screen.queryByRole('option', { name: /Arcanite Bar/ })).toBeNull()
  })

  it('leaves the item page you are on out of Recent', async () => {
    localStorage.setItem(
      'recent-items',
      JSON.stringify([
        h({ region: 'eu', itemId: 12360, name: 'Arcanite Bar' }),
        h(
          { region: 'eu', itemId: 12360, name: 'Arcanite Bar Alliance' },
          'alliance',
        ),
        h({ region: 'us', itemId: 12360, name: 'Arcanite Bar US' }),
      ]),
    )
    setup('/eu/pvp/horde/items/12360')
    await openPalette()
    expect(
      screen.getAllByRole('option', { name: /Arcanite Bar/ }),
    ).toHaveLength(2)
    expect(selected()).toMatch(/Arcanite Bar Alliance/)
  })
})

describe('favourites', () => {
  const FAVOURITES = JSON.stringify([
    h({ region: 'eu', itemId: 12360, name: 'Arcanite Bar' }),
    h({ region: 'us', itemId: 7076, name: 'Essence of Earth' }),
  ])

  afterEach(() => localStorage.clear())

  it('lists favourites after Recent while the query is empty', async () => {
    localStorage.setItem('favourite-items', FAVOURITES)
    localStorage.setItem(
      'recent-items',
      JSON.stringify([{ region: 'us', itemId: 2, name: 'Linen Cloth' }]),
    )
    setup('/us')
    await openPalette()
    const labels = screen
      .getAllByRole('group')
      .map(
        (g) =>
          document.getElementById(g.getAttribute('aria-labelledby')!)
            ?.textContent,
      )
    expect(labels).toEqual([
      'Recent',
      'Favourites',
      'Navigate',
      'Region',
      'Auction house',
    ])
  })

  it('matches favourites when typing and opens the stored region', async () => {
    search.mockResolvedValue([])
    localStorage.setItem('favourite-items', FAVOURITES)
    const router = setup('/us')
    await openPalette()
    type('essence')
    expect(screen.getByRole('option', { name: /^Essence/ })).toBeTruthy()
    expect(screen.queryByRole('option', { name: /Arcanite Bar/ })).toBeNull()
    type('arcanit')
    press('Enter')
    await waitFor(() =>
      expect(location(router)).toBe('/eu/pvp/horde/items/12360'),
    )
  })

  it('shows five favourites not already in Recent while empty, and searches them all', async () => {
    search.mockResolvedValue([])
    const names = [
      'Alpha',
      'Bravo',
      'Charlie',
      'Delta',
      'Echo',
      'Foxtrot',
      'Golf',
    ]
    localStorage.setItem(
      'favourite-items',
      JSON.stringify(
        names.map((name, i) => ({ region: 'us', itemId: i + 1, name })),
      ),
    )
    localStorage.setItem(
      'recent-items',
      JSON.stringify([{ region: 'us', itemId: 1, name: 'Alpha' }]),
    )
    setup('/us')
    await openPalette()
    const shown = names.filter((name) =>
      screen.queryByRole('option', { name: new RegExp(`^${name}`) }),
    )
    expect(shown).toEqual([
      'Alpha',
      'Bravo',
      'Charlie',
      'Delta',
      'Echo',
      'Foxtrot',
    ])
    expect(screen.getAllByRole('option', { name: /^Alpha/ })).toHaveLength(1)
    type('golf')
    expect(screen.getByRole('option', { name: /^Golf/ })).toBeTruthy()
  })
})
