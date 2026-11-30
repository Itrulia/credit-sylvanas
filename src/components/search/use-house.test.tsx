// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { useHouse, useRegion } from './site-commands'

const params: { region?: string; ruleset?: string; faction?: string } =
  vi.hoisted(() => ({}))
vi.mock('@tanstack/react-router', () => ({
  useParams: () => params,
  useNavigate: () => vi.fn(),
}))

const go = (next: typeof params) => {
  delete params.region
  delete params.ruleset
  delete params.faction
  Object.assign(params, next)
}

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('useRegion', () => {
  it('is US with no region in the URL and nothing remembered', () => {
    go({})
    expect(renderHook(() => useRegion()).result.current).toBe('us')
  })

  it('updates open pages when another region is visited', () => {
    go({})
    const { result } = renderHook(() => useRegion())
    go({ region: 'eu' })
    act(() => {
      renderHook(() => useHouse())
    })
    expect(result.current).toBe('eu')
  })
})

describe('useHouse', () => {
  it('is null until a house page was viewed', () => {
    go({ region: 'eu' })
    expect(renderHook(() => useHouse()).result.current).toBeNull()
  })

  it('remembers the URL house for pages without one', () => {
    go({ region: 'eu', ruleset: 'pvp', faction: 'horde' })
    const onHouse = renderHook(() => useHouse())
    expect(onHouse.result.current).toEqual({
      region: 'eu',
      ruleset: 'pvp',
      faction: 'horde',
    })
    onHouse.unmount()
    go({})
    expect(renderHook(() => useHouse()).result.current).toEqual({
      region: 'eu',
      ruleset: 'pvp',
      faction: 'horde',
    })
    // a region page keeps the ruleset and faction
    go({ region: 'us' })
    expect(renderHook(() => useHouse()).result.current).toEqual({
      region: 'us',
      ruleset: 'pvp',
      faction: 'horde',
    })
  })

  it('ignores params that name no house', () => {
    go({ region: 'eu', ruleset: 'rp', faction: 'horde' })
    expect(renderHook(() => useHouse()).result.current).toBeNull()
  })
})
