import { Link } from '@tanstack/react-router'
import type { LinkProps } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import type { House } from '#/lib/house'
import type { HousePage } from '#/lib/search'

export interface HouseLinkProps extends Pick<
  LinkProps,
  'activeProps' | 'activeOptions'
> {
  house: House
  /** a validated HousePage: '' is the market */
  page?: HousePage
  className?: string
  'aria-label'?: string
  onClick?: () => void
  children: ReactNode
}

/** A typed link to one page of a house, for callers that pick the page at runtime. */
export function HouseLink({ house, page = '', ...rest }: HouseLinkProps) {
  const params = {
    region: house.region,
    ruleset: house.ruleset,
    faction: house.faction,
  }
  if (page === '') {
    return <Link to="/$region/$ruleset/$faction" params={params} {...rest} />
  }
  if (page === 'items') {
    return (
      <Link to="/$region/$ruleset/$faction/items" params={params} {...rest} />
    )
  }
  if (page === 'heatmap') {
    return (
      <Link to="/$region/$ruleset/$faction/heatmap" params={params} {...rest} />
    )
  }
  return (
    <Link
      to="/$region/$ruleset/$faction/items/$itemId"
      params={{ ...params, itemId: page.slice('items/'.length) }}
      {...rest}
    />
  )
}
