import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { m } from '#/paraglide/messages.js'
import type { House } from '#/lib/house'
import type { HousePage, Region } from '#/lib/search'
import { cn } from '#/lib/utils'
import { CommandPaletteTrigger } from './command-palette/command-palette-trigger'
import { useCommandPalette } from './command-palette/command-palette-provider'
import { HouseLink } from './house-link'
import { Icon } from './icon'
import { RegionNav } from './region-nav'
import { useCurrentRegion, useHouse, useRegion } from './search/site-commands'
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from './ui/sheet'

const HOUSE_NAV: { label: () => string; page: HousePage }[] = [
  { label: m.shell_navMarket, page: '' },
  { label: m.shell_navItems, page: 'items' },
  { label: m.shell_navHeatmaps, page: 'heatmap' },
]

const navLink =
  'relative inline-flex h-9 items-center px-2 text-sm font-medium text-muted-foreground hover:text-foreground pointer-coarse:h-11'
const navActive =
  'text-foreground after:absolute after:inset-x-2 after:bottom-0 after:h-[3px] after:bg-brand-tomato'

const active = { className: navActive, 'aria-current': 'page' } as const

/** House pages link to the house; without one they go through the chooser. */
function MainNav({
  region,
  house,
  vertical,
  onNavigate,
}: {
  region: Region
  house: House | null
  vertical?: boolean
  onNavigate?: () => void
}) {
  return (
    <nav aria-label={m.shell_mainNavLabel()}>
      <ul className={cn('flex', vertical ? 'flex-col gap-1' : 'gap-1')}>
        {HOUSE_NAV.map((item) => (
          <li key={item.page}>
            {house ? (
              <HouseLink
                house={house}
                page={item.page}
                activeOptions={{
                  exact: item.page === '',
                  includeSearch: false,
                }}
                className={navLink}
                activeProps={active}
                onClick={onNavigate}
              >
                {item.label()}
              </HouseLink>
            ) : (
              <Link
                to="/$region"
                params={{ region }}
                search={item.page ? { next: item.page } : {}}
                className={navLink}
                onClick={onNavigate}
              >
                {item.label()}
              </Link>
            )}
          </li>
        ))}
        <li>
          <Link
            to="/$region/realms"
            params={{ region }}
            className={navLink}
            activeProps={active}
            onClick={onNavigate}
          >
            {m.shell_navRealms()}
          </Link>
        </li>
      </ul>
    </nav>
  )
}

function Wordmark() {
  return (
    <Link
      to="/"
      className="text-display !text-[1.25rem] !leading-6 whitespace-nowrap text-primary no-underline"
    >
      {m.shell_wordmarkLead()}{' '}
      <span className="underline decoration-brand-tomato decoration-[3px] underline-offset-4">
        {m.shell_wordmarkAccent()}
      </span>
    </Link>
  )
}

export function SiteHeader() {
  const current = useCurrentRegion()
  const region = useRegion()
  const house = useHouse()
  const { open } = useCommandPalette()
  const [menuOpen, setMenuOpen] = useState(false)
  return (
    <header className="sticky top-0 z-40 border-b bg-background">
      <div className="page-wrap flex h-14 items-center gap-3">
        <Wordmark />
        <div className="hidden lg:block">
          <MainNav region={region} house={house} />
        </div>
        <div className="hidden flex-1 justify-center md:flex">
          <CommandPaletteTrigger />
        </div>
        <div className="ml-auto flex items-center gap-2">
          {current && (
            <RegionNav current={current} className="hidden lg:block" />
          )}
          <button
            type="button"
            aria-label={m.shell_searchLabel()}
            onClick={open}
            className="inline-flex size-9 items-center justify-center rounded-md hover:bg-accent md:hidden pointer-coarse:size-11"
          >
            <Icon name="search" size={20} />
          </button>
          <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
            <SheetTrigger
              aria-label={m.shell_menuOpenLabel()}
              className="inline-flex size-9 items-center justify-center rounded-md hover:bg-accent lg:hidden pointer-coarse:size-11"
            >
              <Icon name="menu" size={20} />
            </SheetTrigger>
            <SheetContent
              side="right"
              aria-describedby={undefined}
              className="gap-4 p-4"
            >
              <SheetTitle>{m.shell_menuTitle()}</SheetTitle>
              <MainNav
                region={region}
                house={house}
                vertical
                onNavigate={() => setMenuOpen(false)}
              />
              {current && <RegionNav current={current} />}
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  )
}
