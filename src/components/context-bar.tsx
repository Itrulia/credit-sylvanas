import { Link } from '@tanstack/react-router'
import {
  FACTION_LABEL,
  HOUSE_FACTIONS,
  HOUSE_RULESETS,
  RULESET_LABEL,
} from '#/config/houses'
import { m } from '#/paraglide/messages.js'
import type { Faction, HouseRuleset } from '#/lib/search'
import { cn } from '#/lib/utils'
import { Freshness } from './freshness'

export interface ContextBarProps {
  ruleset: HouseRuleset
  faction: Faction
  updatedAt: number | null
  fetchedAt: number | null
}

const segment = 'flex flex-wrap rounded-md border border-input p-0.5'
const option = (current: boolean) =>
  cn(
    'inline-flex h-7 items-center rounded-sm px-2 text-xs font-semibold pointer-coarse:h-10',
    current ? 'bg-accent' : 'text-muted-foreground hover:text-foreground',
  )

/**
 * House switcher (ruleset and faction) and the freshness stamp. The links
 * change one path segment, so the page and its search stay.
 */
export function ContextBar({
  ruleset,
  faction,
  updatedAt,
  fetchedAt,
}: ContextBarProps) {
  return (
    <div className="border-b bg-card">
      <div className="page-wrap flex min-h-10 flex-wrap items-center gap-3 py-1">
        <nav aria-label={m.realms_rulesetLabel()}>
          <ul className={segment}>
            {HOUSE_RULESETS.map((r) => (
              <li key={r}>
                <Link
                  to="."
                  params={(prev: Record<string, string>) => ({
                    ...prev,
                    ruleset: r,
                  })}
                  search={(prev: Record<string, unknown>) => prev}
                  className={option(r === ruleset)}
                >
                  {RULESET_LABEL[r]()}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <nav aria-label={m.shell_factionLabel()}>
          <ul className={segment}>
            {HOUSE_FACTIONS.map((f) => (
              <li key={f}>
                <Link
                  to="."
                  params={(prev: Record<string, string>) => ({
                    ...prev,
                    faction: f,
                  })}
                  search={(prev: Record<string, unknown>) => prev}
                  className={option(f === faction)}
                >
                  {FACTION_LABEL[f]()}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <Freshness
          updatedAt={updatedAt}
          fetchedAt={fetchedAt}
          className="ml-auto"
        />
      </div>
    </div>
  )
}
