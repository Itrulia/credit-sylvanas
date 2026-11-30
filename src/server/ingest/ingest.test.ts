import { env } from 'cloudflare:workers'
import { createScheduledController } from 'cloudflare:test'
import { describe, expect, it, vi } from 'vitest'
import usCsv from '../__fixtures__/region-items.csv?raw'
import euCsv from '../__fixtures__/region-items-eu.csv?raw'
import realmCsv from '../__fixtures__/realm-items.csv?raw'
import { clearArchive, resetTables } from '../test/reset.ts'
import { sentEtag, stubFetch } from '../test/stub-fetch.ts'
import { REALM_HEADER, REGION_HEADER } from './csv.ts'
import { sha256Hex } from './archive.ts'
import { runIngest } from './ingest.ts'
import { REALM_CRON, REGION_CRON, runScheduled } from './jobs.ts'
import { PURGE_URL, purgeEdgeCache } from './purge.ts'

resetTables()

const US = 'forever/us/region/items.csv'
const EU = 'forever/eu/region/items.csv'
const NOW = Date.UTC(2026, 10, 22, 19, 30)
const db = env.DB
const archive = env.ARCHIVE

const imports = () =>
  db
    .prepare('SELECT * FROM imports ORDER BY id')
    .all<Record<string, unknown>>()
    .then((r) => r.results)
const count = (sql: string) =>
  db
    .prepare(sql)
    .first<{ n: number }>()
    .then((r) => r?.n ?? 0)

function regionFile(n: number, iso: string, name = (i: number) => `Item ${i}`) {
  const lines = Array.from(
    { length: n },
    (_, i) => `${i + 1},${name(i + 1)},${100 + i},100,90,0.5,2,${iso}`,
  )
  return [REGION_HEADER, ...lines].join('\n') + '\n'
}

// realm jobs are the ingest path that must not own item names
const REALMS = [
  { region: 'us', slug: 'test', name: 'Test', ruleset: 'pvp' },
] as const
const REALM_A = 'forever/us/realm/test-alliance/items.csv'
function realmFile(n: number, name: (i: number) => string) {
  const lines = Array.from(
    { length: n },
    (_, i) => `${i + 1},${name(i + 1)},100,90,90,0,2026-11-22T08:58:00Z`,
  )
  return [REALM_HEADER, ...lines].join('\n') + '\n'
}

describe('runIngest', () => {
  it('imports region files, records provenance and archives the raw file', async () => {
    await clearArchive()
    const fetchFn = stubFetch({
      [US]: { body: usCsv, etag: '"us1"' },
      [EU]: { body: euCsv, etag: '"eu1"' },
    })
    const results = await runIngest(db, archive, fetchFn, {
      kind: 'region',
      now: NOW,
    })

    expect(results.map((r) => [r.status, r.reason])).toEqual([
      ['imported', null],
      ['imported', null],
    ])
    expect(fetchFn).toHaveBeenCalledTimes(2)

    const [, us] = await imports()
    const key = 'forever/us/region/items/2026-11-20T08:54:05Z.csv.gz'
    expect(us).toMatchObject({
      region: 'us',
      kind: 'region',
      status: 'imported',
      rows: 40,
      etag: '"us1"',
      r2_key: key,
      updated_at: Date.parse('2026-11-20T08:54:05Z') / 1000,
      fetched_at: NOW / 1000,
    })

    const obj = await archive.get(key)
    expect(obj?.httpMetadata?.contentType).toBe('application/gzip')
    const raw = await new Response(
      obj!.body.pipeThrough(new DecompressionStream('gzip')),
    ).text()
    expect(raw).toBe(usCsv)
    expect(us.sha256).toBe(await sha256Hex(raw))

    expect(
      await count(
        `SELECT count(*) AS n FROM region_snapshots WHERE region = 'us'`,
      ),
    ).toBe(40)
    expect(
      await count(
        `SELECT count(*) AS n FROM region_snapshots s WHERE region = 'us' AND import_id <> ${Number(us.id)}`,
      ),
    ).toBe(0)
    const stray = await count(
      'SELECT count(*) AS n FROM region_snapshots s LEFT JOIN imports i ON i.id = s.import_id WHERE i.id IS NULL',
    )
    expect(stray).toBe(0)
  })

  it('fails loudly on a header mismatch and writes no prices', async () => {
    const fetchFn = stubFetch({
      [US]: { body: 'itemId,name,price\n1,x,3\n', etag: '"bad"' },
    })
    const [, us] = await runIngest(db, archive, fetchFn, {
      kind: 'region',
      now: NOW,
    })
    expect(us.status).toBe('failed')
    expect(us.reason).toMatch(/unexpected header/)
    expect(await count('SELECT count(*) AS n FROM region_snapshots')).toBe(0)
  })

  it('reuses the ETag of a failed 200 on the next run', async () => {
    const fetchFn = stubFetch({ [US]: { body: 'garbage', etag: '"broken"' } })
    await runIngest(db, archive, fetchFn, { kind: 'region', now: NOW })
    await runIngest(db, archive, fetchFn, {
      kind: 'region',
      now: NOW + 3_600_000,
    })
    expect(sentEtag(fetchFn, 1)).toBeNull()
    expect(sentEtag(fetchFn, 3)).toBe('"broken"')
    const rows = await imports()
    expect(
      rows
        .filter(
          (r) =>
            r.source_url === `https://public-data.tradeskillmaster.com/${US}`,
        )
        .map((r) => [r.status, r.reason]),
    ).toEqual([
      ['failed', expect.stringMatching(/header/)],
      ['skipped', 'not modified'],
    ])
  })

  it.each([
    ['write', 'batch'],
    ['archive', 'put'],
  ] as const)(
    'refetches a file whose %s failed instead of sending its ETag',
    async (_, method) => {
      const day1 = stubFetch({
        [US]: { body: regionFile(3, '2026-11-20T08:00:00Z'), etag: '"1"' },
      })
      await runIngest(db, archive, day1, { kind: 'region', now: NOW })
      const day2 = stubFetch({
        [US]: { body: regionFile(3, '2026-11-21T08:00:00Z'), etag: '"2"' },
      })
      const transient = new Error('D1_ERROR: transient')
      const spy =
        method === 'batch'
          ? vi.spyOn(db, 'batch').mockRejectedValueOnce(transient)
          : vi.spyOn(archive, 'put').mockRejectedValueOnce(transient)
      const [, failed] = await runIngest(db, archive, day2, {
        kind: 'region',
        now: NOW + 86_400_000,
      })
      spy.mockRestore()
      expect(failed.status).toBe('failed')
      const [, retry] = await runIngest(db, archive, day2, {
        kind: 'region',
        now: NOW + 90_000_000,
      })
      // the last good file's ETag, never the one that failed to store
      expect(sentEtag(day2, 3)).toBe('"1"')
      expect(retry.status).toBe('imported')
    },
  )

  it('records a 304 as skipped', async () => {
    const fetchFn = stubFetch({ [US]: { body: usCsv, etag: '"same"' } })
    await runIngest(db, archive, fetchFn, { kind: 'region', now: NOW })
    const [, second] = await runIngest(db, archive, fetchFn, {
      kind: 'region',
      now: NOW + 1000,
    })
    expect(second).toMatchObject({ status: 'skipped', reason: 'not modified' })
    expect(sentEtag(fetchFn, 3)).toBe('"same"')
  })

  it('skips an unchanged updatedAt without writing to R2', async () => {
    await clearArchive()
    await runIngest(
      db,
      archive,
      stubFetch({ [US]: { body: usCsv, etag: '"a"' } }),
      { kind: 'region', now: NOW },
    )
    const put = vi.spyOn(archive, 'put')
    const [, second] = await runIngest(
      db,
      archive,
      stubFetch({ [US]: { body: usCsv, etag: '"b"' } }),
      {
        kind: 'region',
        now: NOW + 1000,
      },
    )
    expect(second).toMatchObject({
      status: 'skipped',
      reason: 'same updatedAt',
    })
    expect(put).not.toHaveBeenCalled()
    put.mockRestore()
    expect((await archive.list()).objects).toHaveLength(1)
  })

  it('fails when the row count drops under half of the last import', async () => {
    await runIngest(
      db,
      archive,
      stubFetch({
        [US]: { body: regionFile(100, '2026-11-20T08:54:05Z'), etag: '"1"' },
      }),
      {
        kind: 'region',
        now: NOW,
      },
    )
    const [, second] = await runIngest(
      db,
      archive,
      stubFetch({
        [US]: { body: regionFile(40, '2026-11-21T08:54:05Z'), etag: '"2"' },
      }),
      { kind: 'region', now: NOW + 86_400_000 },
    )
    expect(second.status).toBe('failed')
    expect(second.reason).toMatch(/under half/)
  })

  it('upserts a later scan on the same day and adds the next day', async () => {
    await runIngest(
      db,
      archive,
      stubFetch({
        [US]: { body: regionFile(3, '2026-11-20T01:00:00Z'), etag: '"1"' },
      }),
      {
        kind: 'region',
        now: NOW,
      },
    )
    const later = regionFile(3, '2026-11-20T09:00:00Z').replace(
      '1,Item 1,100,',
      '1,Item 1,555,',
    )
    await runIngest(
      db,
      archive,
      stubFetch({ [US]: { body: later, etag: '"2"' } }),
      { kind: 'region', now: NOW },
    )
    const next = regionFile(3, '2026-11-21T09:00:00Z')
    await runIngest(
      db,
      archive,
      stubFetch({ [US]: { body: next, etag: '"3"' } }),
      {
        kind: 'region',
        now: NOW + 86_400_000,
      },
    )
    const rows = await db
      .prepare(
        `SELECT day, market_value, updated_at FROM region_snapshots WHERE region = 'us' AND item_id = 1 ORDER BY day`,
      )
      .all<{ day: number; market_value: number; updated_at: number }>()
    expect(rows.results.map((r) => r.market_value)).toEqual([555, 100])
    expect(rows.results[0].updated_at).toBe(
      Date.parse('2026-11-20T09:00:00Z') / 1000,
    )
    const item = await db
      .prepare('SELECT first_seen, last_seen FROM items WHERE id = 1')
      .first()
    expect(item).toEqual({
      first_seen: rows.results[0].day,
      last_seen: rows.results[1].day,
    })
  })

  it('lets only us and eu overwrite item names', async () => {
    await runIngest(
      db,
      archive,
      stubFetch({
        [US]: {
          body: regionFile(2, '2026-11-20T08:00:00Z', (i) => `US ${i}`),
          etag: '"u"',
        },
      }),
      { kind: 'region', now: NOW },
    )
    await runIngest(
      db,
      archive,
      stubFetch({
        [REALM_A]: { body: realmFile(3, (i) => `Realm ${i}`), etag: '"r"' },
      }),
      { kind: 'realm', now: NOW, realms: REALMS },
    )
    const names = await db
      .prepare('SELECT name FROM items ORDER BY id')
      .all<{ name: string }>()
    expect(names.results.map((r) => r.name)).toEqual([
      'US 1',
      'US 2',
      'Realm 3',
    ])
  })

  it('accepts empty names but never lets one overwrite a known name', async () => {
    await runIngest(
      db,
      archive,
      stubFetch({
        [US]: {
          body: regionFile(2, '2026-11-20T08:00:00Z', (i) =>
            i === 1 ? '' : `US ${i}`,
          ),
          etag: '"u"',
        },
      }),
      { kind: 'region', now: NOW },
    )
    await runIngest(
      db,
      archive,
      stubFetch({
        [REALM_A]: {
          body: realmFile(2, (i) => (i === 1 ? 'Realm 1' : '')),
          etag: '"r"',
        },
      }),
      { kind: 'realm', now: NOW, realms: REALMS },
    )
    const names = await db
      .prepare('SELECT name FROM items ORDER BY id')
      .all<{ name: string }>()
    expect(names.results.map((r) => r.name)).toEqual(['Realm 1', 'US 2'])
  })

  it('writes a 2,500-row file in three chunks inside one batch', async () => {
    const batch = vi.spyOn(db, 'batch')
    const started = Date.now()
    const [, us] = await runIngest(
      db,
      archive,
      stubFetch({
        [US]: {
          body: regionFile(2_500, '2026-11-20T08:54:05Z'),
          etag: '"big"',
        },
      }),
      { kind: 'region', now: NOW },
    )
    expect(us.status).toBe('imported')
    expect(batch).toHaveBeenCalledTimes(1)
    // 1 import + 3 item chunks + 3 snapshot chunks
    expect(batch.mock.calls[0][0]).toHaveLength(7)
    batch.mockRestore()
    expect(await count('SELECT count(*) AS n FROM region_snapshots')).toBe(
      2_500,
    )

    // a full 7,800-row file stays far below the 30 s batch limit
    const t = Date.now()
    await runIngest(
      db,
      archive,
      stubFetch({
        [US]: {
          body: regionFile(7_800, '2026-11-21T08:54:05Z'),
          etag: '"full"',
        },
      }),
      { kind: 'region', now: NOW + 86_400_000 },
    )
    expect(Date.now() - t).toBeLessThan(10_000)
    expect(t - started).toBeLessThan(10_000)
  })

  it('rolls the whole file back when the batch fails on its last statement', async () => {
    await runIngest(
      db,
      archive,
      stubFetch({
        [US]: { body: regionFile(3, '2026-11-20T08:00:00Z'), etag: '"1"' },
      }),
      {
        kind: 'region',
        now: NOW,
      },
    )
    const realBatch = db.batch.bind(db)
    const spy = vi.spyOn(db, 'batch').mockImplementation((stmts) =>
      realBatch([
        ...stmts,
        // breaks the region CHECK, so the transaction aborts on its last statement
        db.prepare(
          `INSERT INTO imports (region, kind, source_url, fetched_at, status) VALUES ('xx', 'region', 'u', 0, 'failed')`,
        ),
      ]),
    )
    const [, second] = await runIngest(
      db,
      archive,
      stubFetch({
        [US]: { body: regionFile(3, '2026-11-21T08:00:00Z'), etag: '"2"' },
      }),
      { kind: 'region', now: NOW + 86_400_000 },
    )
    spy.mockRestore()
    expect(second.status).toBe('failed')
    expect(second.reason).toMatch(/write failed/)
    const rows = await imports()
    const usRows = rows.filter((r) => r.region === 'us')
    expect(usRows.map((r) => r.status)).toEqual(['imported', 'failed'])
    expect(usRows[1].r2_key).toBe(
      'forever/us/region/items/2026-11-21T08:00:00Z.csv.gz',
    )
    expect(
      await count('SELECT count(DISTINCT day) AS n FROM region_snapshots'),
    ).toBe(1)
  })

  it('keeps every day of a 100-day run', async () => {
    for (let d = 0; d < 100; d++) {
      const iso = new Date(Date.UTC(2026, 5, 1, 8) + d * 86_400_000)
        .toISOString()
        .replace('.000', '')
      await runIngest(
        db,
        archive,
        stubFetch({ [US]: { body: regionFile(2, iso), etag: `"d${d}"` } }),
        {
          kind: 'region',
          now: Date.parse(iso) + 3_600_000,
        },
      )
    }
    expect(
      await count(
        `SELECT count(DISTINCT day) AS n FROM region_snapshots WHERE region = 'us'`,
      ),
    ).toBe(100)
  })

  it('makes no fetch for realm jobs with an empty realm list', async () => {
    const fetchFn = stubFetch({})
    expect(
      await runIngest(db, archive, fetchFn, {
        kind: 'realm',
        now: NOW,
        realms: [],
      }),
    ).toEqual([])
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('ingests configured realm files for both factions and rejects a 1970 scan', async () => {
    const realms = [
      { region: 'us', slug: 'test', name: 'Test', ruleset: 'pvp' },
    ] as const
    const good = realmCsv.replaceAll(
      '1970-03-03T08:58:00Z',
      '2026-11-22T08:58:00Z',
    )
    const fetchFn = stubFetch({
      'forever/us/realm/test-alliance/items.csv': { body: good, etag: '"a"' },
      'forever/us/realm/test-horde/items.csv': { body: realmCsv, etag: '"h"' },
    })
    const results = await runIngest(db, archive, fetchFn, {
      kind: 'realm',
      now: NOW,
      realms,
    })
    expect(results.map((r) => r.status)).toEqual(['imported', 'failed'])
    expect(results[1].reason).toMatch(/implausible updatedAt/)
    const rows = await count(
      `SELECT count(*) AS n FROM realm_snapshots WHERE realm = 'test' AND faction = 'alliance'`,
    )
    expect(rows).toBe(20)
    const [first] = await imports()
    expect(first).toMatchObject({
      kind: 'realm',
      realm: 'test-alliance',
      r2_key:
        'forever/us/realm/test-alliance/items/2026-11-22T08:58:00Z.csv.gz',
    })
  })

  it('archives every ruleset scan but stores rows for the first scan of a day only', async () => {
    const realms = [
      { region: 'us', slug: 'daily', name: 'Daily', ruleset: 'pvp' },
    ] as const
    const scan = (iso: string) =>
      realmCsv.replaceAll('1970-03-03T08:58:00Z', iso)
    const files: Parameters<typeof stubFetch>[0] = {}
    const fetchFn = stubFetch(files)
    const run = async (iso: string, etag: string) => {
      files['forever/us/realm/daily-alliance/items.csv'] = {
        body: scan(iso),
        etag,
      }
      const [result] = await runIngest(db, archive, fetchFn, {
        kind: 'realm',
        now: NOW,
        realms,
      })
      return result
    }
    const scans = () =>
      db
        .prepare(
          `SELECT DISTINCT updated_at FROM realm_snapshots WHERE realm = 'daily' ORDER BY 1`,
        )
        .all<{ updated_at: number }>()
        .then((r) => r.results.map((x) => x.updated_at))

    expect((await run('2026-11-21T08:58:00Z', '"1"')).status).toBe('imported')
    const later = await run('2026-11-21T11:58:00Z', '"2"')
    expect(later).toMatchObject({ status: 'skipped', reason: 'archived only' })
    expect((await run('2026-11-22T02:58:00Z', '"3"')).status).toBe('imported')

    expect(await scans()).toEqual([
      Date.parse('2026-11-21T08:58:00Z') / 1000,
      Date.parse('2026-11-22T02:58:00Z') / 1000,
    ])
    // every scan is in R2, and the archived-only one is logged with its key
    const keys = (
      await env.ARCHIVE.list({ prefix: 'forever/us/realm/daily-alliance/' })
    ).objects.map((o) => o.key)
    expect(keys).toHaveLength(3)
    const logged = (await imports()).find((r) => r.reason === 'archived only')
    expect(logged).toMatchObject({
      r2_key:
        'forever/us/realm/daily-alliance/items/2026-11-21T11:58:00Z.csv.gz',
      etag: '"2"',
    })
  })

  it('never removes rows: no such statement anywhere in ingest', () => {
    const word = ['DEL', 'ETE'].join('')
    const sources = import.meta.glob('./*.ts', {
      query: '?raw',
      import: 'default',
      eager: true,
    })
    const files = Object.entries(sources).filter(
      ([f]) => !f.endsWith('.test.ts'),
    )
    expect(files.length).toBeGreaterThanOrEqual(4)
    for (const [file, text] of files) {
      expect(new RegExp(`\\b${word}\\b`, 'i').test(text), file).toBe(false)
    }
  })
})

describe('runScheduled', () => {
  it('checks the region files every hour', () => {
    expect(REGION_CRON).toBe('50 * * * *')
  })

  it('runs the region ingest for REGION_CRON', async () => {
    const fetchFn = stubFetch({ [US]: { body: usCsv, etag: '"x"' } })
    const results = await runScheduled(
      createScheduledController({ cron: REGION_CRON, scheduledTime: NOW }),
      env,
      fetchFn,
    )
    expect(results.map((r) => r.status)).toEqual(['failed', 'imported'])
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  it('fetches both factions of every ruleset realm for REALM_CRON', async () => {
    const fetchFn = stubFetch({})
    await runScheduled(
      createScheduledController({ cron: REALM_CRON, scheduledTime: NOW }),
      env,
      fetchFn,
    )
    const urls = fetchFn.mock.calls.map((c) => c[0])
    expect(urls).toHaveLength(16)
    expect(urls).toContain(
      'https://public-data.tradeskillmaster.com/forever/eu/realm/pvp-alliance/items.csv',
    )
    expect(urls).toContain(
      'https://public-data.tradeskillmaster.com/forever/us/realm/roleplay-pvp-horde/items.csv',
    )
  })

  it('throws on an unknown cron', async () => {
    await expect(
      runScheduled(
        createScheduledController({ cron: '* * * * *' }),
        env,
        stubFetch({}),
      ),
    ).rejects.toThrow('Unknown cron * * * * *')
  })

  it('throws when a file fails for a reason other than a missing file', async () => {
    const fetchFn = stubFetch({ [US]: { body: 'nope', etag: '"n"' } })
    await expect(
      runScheduled(
        createScheduledController({ cron: REGION_CRON, scheduledTime: NOW }),
        env,
        fetchFn,
      ),
    ).rejects.toThrow(/ingest failed/)
  })

  describe('cache purge', () => {
    const purgeEnv = { ...env, CF_PURGE_TOKEN: 'tok', CF_ZONE_ID: 'zone' }
    const purges = (fn: ReturnType<typeof stubFetch>) =>
      fn.mock.calls.filter(([url]) => url.startsWith(PURGE_URL))
    const regionRun = () =>
      createScheduledController({ cron: REGION_CRON, scheduledTime: NOW })

    it('purges everything once after a run that imported a file', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const fetchFn = stubFetch({
        [US]: { body: usCsv, etag: '"x"' },
        [EU]: { body: euCsv, etag: '"y"' },
      })
      await runScheduled(regionRun(), purgeEnv, fetchFn)
      const calls = purges(fetchFn)
      expect(calls).toHaveLength(1)
      const [url, init] = calls[0]
      expect(url).toBe(`${PURGE_URL}/zone/purge_cache`)
      expect(init?.method).toBe('POST')
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer tok')
      expect(JSON.parse(String(init?.body))).toEqual({ purge_everything: true })
    })

    it('does not purge when nothing was imported', async () => {
      const fetchFn = stubFetch({ [US]: { body: usCsv, etag: '"x"' } })
      await runScheduled(regionRun(), env, fetchFn)
      await runScheduled(regionRun(), purgeEnv, fetchFn)
      expect(purges(fetchFn)).toHaveLength(0)
    })

    it('does not purge without the token', async () => {
      const fetchFn = stubFetch({ [US]: { body: usCsv, etag: '"x"' } })
      await runScheduled(
        regionRun(),
        { ...purgeEnv, CF_PURGE_TOKEN: '' },
        fetchFn,
      )
      expect(purges(fetchFn)).toHaveLength(0)
    })

    it('logs a failed purge and never throws', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      await purgeEdgeCache(
        { CF_PURGE_TOKEN: 't', CF_ZONE_ID: 'z' },
        vi.fn(() => Promise.reject(new Error('offline'))),
      )
      await purgeEdgeCache(
        { CF_PURGE_TOKEN: 't', CF_ZONE_ID: 'z' },
        vi.fn(async () => new Response('no', { status: 403 })),
      )
      expect(log).toHaveBeenCalledTimes(2)
    })
  })
})
