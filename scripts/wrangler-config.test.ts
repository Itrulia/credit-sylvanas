import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { AH_CRON, REALM_CRON, REGION_CRON } from '../src/server/ingest/jobs.ts'
import { parseJsonc } from './jsonc.ts'

interface Config {
  main: string
  triggers: { crons: string[] }
  d1_databases: { binding: string; database_name: string }[]
  r2_buckets: { binding: string; bucket_name: string }[]
  routes: { pattern: string; custom_domain: boolean }[]
  vars: Record<string, string>
  queues: {
    producers: { binding: string; queue: string }[]
    consumers: { queue: string; max_batch_size: number }[]
  }
}

const config = parseJsonc(readFileSync('wrangler.jsonc', 'utf8')) as Config

it('declares every cron constant exactly', () => {
  expect(config.triggers.crons).toContain(REGION_CRON)
  expect(config.triggers.crons).toContain(REALM_CRON)
  expect(config.triggers.crons).toContain(AH_CRON)
  expect(config.triggers.crons).toHaveLength(3)
})

it('consumes the auction house queue one house per invocation', () => {
  // a big house needs about half of the 128 MB an invocation gets
  expect(config.queues.producers).toEqual([
    { binding: 'AH_QUEUE', queue: 'credit-sylvanas-ah' },
  ])
  expect(config.queues.consumers).toEqual([
    expect.objectContaining({ queue: 'credit-sylvanas-ah', max_batch_size: 1 }),
  ])
})

it('binds DB and ARCHIVE and points main at the custom entry', () => {
  expect(config.main).toBe('src/server.ts')
  expect(config.d1_databases).toEqual([
    expect.objectContaining({
      binding: 'DB',
      database_name: 'credit-sylvanas-prices',
    }),
  ])
  expect(config.r2_buckets).toEqual([
    { binding: 'ARCHIVE', bucket_name: 'credit-sylvanas-tsm-archive' },
  ])
})

it('serves the apex and www as custom domains', () => {
  expect(config.routes).toEqual([
    { pattern: 'credit-sylvanas.app', custom_domain: true },
    { pattern: 'www.credit-sylvanas.app', custom_domain: true },
  ])
  expect(config.vars.CF_ZONE_ID).toBe('1470133806d42c3c2c019ffc63d13ad0')
})
