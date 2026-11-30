import { useEffect } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { HouseLink } from '#/components/house-link'
import {
  FACTION_LABEL,
  HOUSE_FACTIONS,
  HOUSE_RULESETS,
  RULESET_LABEL,
  houseLabel,
} from '#/config/houses'
import { REGION_INFO } from '#/config/regions'
import { housePath } from '#/lib/house'
import { readLastHouse } from '#/lib/last-house'
import type { HousePage, Region } from '#/lib/search'
import { m } from '#/paraglide/messages.js'

export interface HouseChooserProps {
  region: Region
  /** the house page every link opens: '' is the market */
  next: HousePage
}

const card =
  'inline-flex h-9 flex-1 items-center justify-center rounded-md border border-input px-3 text-sm font-medium hover:bg-accent pointer-coarse:h-11'

/** Same HTML for every viewer; a remembered house takes over after hydration. */
export function HouseChooser({ region, next }: HouseChooserProps) {
  const navigate = useNavigate()
  useEffect(() => {
    const last = readLastHouse()
    if (last?.ruleset && last.faction) {
      void navigate({
        href: housePath(
          { region, ruleset: last.ruleset, faction: last.faction },
          next,
        ),
        replace: true,
      })
    }
  }, [navigate, next, region])
  const name = REGION_INFO[region].name
  return (
    <div className="page-wrap space-y-6 py-6">
      <header className="max-w-prose space-y-1">
        <h1 className="text-display">{m.chooser_heading({ region: name })}</h1>
        <p className="text-muted-foreground">{m.chooser_intro()}</p>
      </header>
      <ul
        aria-label={m.chooser_listLabel({ region: name })}
        className="grid gap-3 sm:grid-cols-2"
      >
        {HOUSE_RULESETS.map((ruleset) => (
          <li key={ruleset} className="space-y-3 rounded-md border bg-card p-4">
            <h2 className="text-title">{RULESET_LABEL[ruleset]()}</h2>
            <p className="flex gap-2">
              {HOUSE_FACTIONS.map((faction) => (
                <HouseLink
                  key={faction}
                  house={{ region, ruleset, faction }}
                  page={next}
                  aria-label={houseLabel(ruleset, faction)}
                  className={card}
                >
                  {FACTION_LABEL[faction]()}
                </HouseLink>
              ))}
            </p>
          </li>
        ))}
      </ul>
    </div>
  )
}
