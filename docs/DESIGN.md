# Design spec

This merges the four specialist reports into one spec. Each decision is made once, here. `docs/CONTEXT.md` still wins on data source, TSM terms and architecture. Where a report disagreed, the resolution is tagged **[R]**.

---

## 1. Product summary and jobs

A public, login-free price site for WoW Forever auction houses in us/eu/kr/tw. It runs as one Cloudflare Worker, shows today's TSM prices and keeps its own daily history in Cloudflare D1. Nothing is ever deleted, but the UI and every query stop at the last 90 days. History starts on the first ingest, so every view has to work with only one snapshot. The rule that makes this work: **"vs 60-day average" (`marketValue / historical`) is the default signal everywhere.** TSM ships it from day one. Day-over-day (`d1`) and 7-day (`d7`) change switch on once our own snapshots exist.

| # | Job | Users | Shortest path |
|---|---|---|---|
| 1 | What is X worth right now? | casuals, crafters, guild bankers | `/` or Mod+K (⌘K or Ctrl+K) anywhere, type, Enter, item detail |
| 2 | What's hot or mispriced? | flippers | `/$region` (Market): Hottest table, Biggest increase and decrease bars, market map |
| 3 | Buy now or wait? | crafters, flippers | Item detail Statistics grid (value and sales, other regions, two weekday heatmaps), each range in the URL |
| 4 | Price or sort a whole list | bankers, crafters | `/$region/items?q=&sort=` |
| 5 | Where is X cheaper or out of line? | flippers, multi-region players | `/$region/heatmap` |

Realm, faction and ruleset are optional context layered over a region. `src/config/realms.ts` ships empty, so v1 is region-first and every realm control has an honest empty state.

---

## 2. Route map

Shared schemas live in `src/lib/search.ts`. Every field uses `.catch()`, so a bad URL falls back to the default instead of throwing. Every field that has a default is written `X.default(d).catch(d)`, never `X.catch(d)` alone: in zod 4.6 `.catch()` keeps the input type required, so `<Link>` would demand every search key and `stripSearchParams` could not strip it. In the table below, `X.catch(d)` is shorthand for `X.default(d).catch(d)`.

Search reaches loaders only through `loaderDeps`. Each route with search-dependent data declares `loaderDeps: ({ search }) => ({ ...the keys its fns take })`, including `realm`/`faction` inherited from `$region`. A loader that reads search any other way will not re-run when the URL changes.

```ts
export const Region = z.enum(['us', 'eu', 'kr', 'tw'])
export const Faction = z.enum(['alliance', 'horde'])
export const Ruleset = z.enum(['normal', 'pvp', 'rp', 'rp-pvp'])
export const contextSearch = z.object({
  realm: z.string().optional().catch(undefined),
  faction: Faction.optional().catch(undefined),
})
export const HeatmapN = z.literal([10, 25, 50])
export const heatmapSearch = z.object({
  n: HeatmapN.default(25).catch(25),                                            // rows in every heatmap
  sort: z.enum(['volume', 'spread', 'name']).default('volume').catch('volume'), // cross-region table only
  metric: z.enum(['index', 'price']).default('index').catch('index'),           // cross-region cell text; colour is always the index
})
// The UI never shows more than 90 days, so there is no 'all'
export const StatRange = z.enum(['7d', '30d', '90d'])
export const itemSearch = z.object({
  mvRange: StatRange.default('30d').catch('30d'),     // card 1, market value and quantity
  cmpRange: StatRange.default('30d').catch('30d'),    // card 2, other regions (or realm vs region)
  heatRange: StatRange.default('90d').catch('90d'),   // card 3, market value heatmap
  salesRange: StatRange.default('90d').catch('90d'),  // card 4, sales heatmap
})
export const MoverBy = z.enum(['price', 'sales'])
```

`heatmapSearch` has no `dir`: `volume` and `spread` sort descending (null spread last) and `name` ascending. WP0 tests that `?n=50` arrives as the number 50, because a string would silently fall back to 25.

| File | URL | Params / search | SSR mode, and why | Loader data |
|---|---|---|---|---|
| `__root.tsx` | – | – | Shell for every route. Head links fonts. An inline theme script sets `.dark` before paint | – |
| `index.tsx` | `/` | – | **Prerendered static.** It has no data | none: 4 region cards, one-line pitch, footer |
| `about.tsx` | `/about` | – | **Prerendered static.** The Data log section is the one dynamic part: a `ClientOnly` component reads `importLogQuery()` with `useQuery` after hydration, so the prerender never touches D1 | none: glossary, cadence, credit, not-affiliated note. Client-side: Data log |
| `$region.tsx` (layout) | `/$region/*` | `beforeLoad`: invalid region throws `notFound()`. `validateSearch: contextSearch`. `search.middlewares: [retainSearchParams(['realm','faction'])]`. A realm not in `realms.ts` for the region throws `notFound()` (**[R]** 404, no silent redirect). A realm with no faction redirects with `faction:'alliance'` | SSR | `getRegionStatus({region})` gives `{hasData, updatedAt, fetchedAt, firstDay, lastDay, days}` for the context bar, freshness and stale banner. `hasData: false` throws a 503 (§8) |
| `$region/index.tsx` | `/$region` | `hot: z.enum(['gold','traded']).catch('gold')`, `movers: z.enum(['vs_hist','d1','d7']).catch('vs_hist')`, `by: MoverBy.catch('price')`. `by=sales` has no `vs_hist` window (TSM ships no 60-day sales average), so the loader turns `sales` + `vs_hist` into `d7` when available, else `d1`, else the unavailable state | **SSR + streaming.** Hottest and both mover bar charts are awaited so the page indexes. The market map streams: its `useSuspenseQuery` sits in a `<Suspense>` with a fixed-size skeleton and has no loader prefetch, so the read starts during render, the skeleton flushes first and the map arrives in the same response (a prefetch that finished before render would skip the skeleton) | awaited: `getHottest`, `getMovers` (dir 1 and dir −1). streamed from render, not the loader: `getMarketMap` |
| `$region/items/index.tsx` | `/$region/items` | `q: z.string().trim().max(64).catch('')`, `sort: z.enum(['name','marketValue','historical','vsHist','avgSalePrice','soldPerDay','saleRate']).catch('soldPerDay')`, `dir: z.enum(['asc','desc']).catch('desc')`, `page: z.number().int().min(1).catch(1)`, plus `stripSearchParams` for defaults | **SSR, awaited.** The table is the page, and each state is a shareable URL | `listItems(...)` gives 50 rows plus `total` |
| `$region/items/$itemId.tsx` | `/$region/items/$itemId` | `itemId` checked with `z.coerce.number().int().positive().max(1_000_000)` in `beforeLoad`, else `notFound()`. The param stays a string, so the loader passes `Number(params.itemId)` to fns. `validateSearch: itemSearch`, `search.middlewares: [stripSearchParams({ mvRange: '30d', cmpRange: '30d', heatRange: '90d', salesRange: '90d' })]`. `loaderDeps` is `{ realm, faction }` only: the four ranges filter the 90-day payload in render and never refetch | **SSR + streaming.** Name and current stats are awaited for `<title>` and SEO. History is deferred. Cards 1 and 2 use TanStack Charts, which renders their SVG on the server at `initialWidth` and refits after mount. The two heatmaps are plain SVG and render on the server | awaited: `getItem`. deferred: `getItemHistory` |
| `$region/heatmap.tsx` | `/$region/heatmap` | `validateSearch: heatmapSearch`, `search.middlewares: [stripSearchParams({ n: 25, sort: 'volume', metric: 'index' })]`. `loaderDeps` is `{ n }` only: `sort` and `metric` are applied in render and never refetch | **SSR + streaming.** All three heatmaps are HTML tables and a CSS grid, so they render fully on the server with no `ClientOnly`. The cross-region table and the 60-day grid are awaited so the page indexes with real numbers. The day-by-day table is the largest payload and sits below the fold, so it streams | awaited: `getHeatmap`. deferred: `getDailyChange` |
| `$region/realms.tsx` | `/$region/realms` | `ruleset: z.enum(['all', ...Ruleset.options]).catch('all')` | SSR with no server fn. Data is the static `realms.ts` import | none |

In the Loader data column, awaited means `await context.queryClient.ensureQueryData(xQuery(input))` and deferred means `void context.queryClient.prefetchQuery(xQuery(input))` with no await (see Client data below). Loaders return no data of their own; components read the cache.

No route uses `ssr:'data-only'`, and every chart renders on the server.

**Per-route SSR mode.** The router's `ssr` option accepts `true | false | 'data-only'` (or a function returning one; `SSROption` in router-core 1.170). Every route file sets `ssr: true` explicitly, so the choice is visible in code and a grep can check it. "Prerendered static" means `ssr: true` plus an entry in `pages` below.

**Full-document SSR.** `__root.tsx` keeps `shellComponent: RootDocument`, which renders `<html lang="en" suppressHydrationWarning>`, `<head><HeadContent/></head>` and `<body>…<Scripts/></body>`. `suppressHydrationWarning` is required because the theme script changes the `<html>` class before hydration. The theme script is a `<ScriptOnce>` (exported by `@tanstack/react-router`) at the top of `<head>`. Devtools render only when `import.meta.env.DEV` (see TanStack Devtools below).

**Client data: TanStack Query.** Every read of server data on the client goes through TanStack Query (`@tanstack/react-query` plus `@tanstack/react-router-ssr-query`). No component calls `fetch` or a server fn inside `useEffect`.
- Each `src/server/fns/*.ts` file exports a `queryOptions()` factory next to each fn, for example `hottestQuery = (input: HottestInput) => queryOptions({ queryKey: ['hottest', input], queryFn: () => getHottest({ data: input }) })`. The key is the fn name plus its full validated input. These files are imported by routes and components, so they never import `#/server/db` at the top level (§2 Server-only boundary).
- `src/router.tsx` creates one `QueryClient` per `getRouter()` call (so per SSR request), with `defaultOptions.queries.staleTime: 60 * 60_000` and `refetchOnWindowFocus: false`, because data changes at most every few hours. It passes `context: { queryClient }` to `createRouter` and then calls `setupRouterSsrQueryIntegration({ router, queryClient })`, which dehydrates the cache into the SSR stream, hydrates it on the client and wraps the app in `QueryClientProvider`. `__root.tsx` uses `createRootRouteWithContext<{ queryClient: QueryClient }>()`.
- Loaders: `await context.queryClient.ensureQueryData(...)` for what must be in the first HTML (title, H1, SEO tables), and `void context.queryClient.prefetchQuery(...)` without await for streamed sections. The integration streams a prefetched query's result into the same response.
- Components read with `useSuspenseQuery(xQuery(input))`, built from the same `loaderDeps` the loader used, so the key matches and nothing refetches on hydration. A streamed section wraps its reader in `<Suspense fallback={<Skeleton/>}>` inside its section error boundary (§8 "Section failed"). `<Await>` and `defer()` are not used.
- Client-initiated reads use the same factories: the palette's item search (`searchItemsQuery`, debounced with TanStack Pacer) and the About Data log (`importLogQuery`, `useQuery` inside `ClientOnly`). Search and range changes that live in the URL re-run the loader, which hits the cache first.
- Status checks that decide 404/503 read the `ensureQueryData` result in the loader, so `notFound()` and the 503 status still happen before render.

**TanStack Devtools (dev only).** `__root.tsx` keeps the scaffold's single `<TanStackDevtools>` (`@tanstack/react-devtools`, with `@tanstack/devtools-vite` in `vite.config.ts`) and registers one panel per TanStack library in use: Router (`@tanstack/react-router-devtools`), Query (`@tanstack/react-query-devtools`), Form (`@tanstack/react-form-devtools`), Pacer (`@tanstack/react-pacer-devtools`) and Hotkeys (`@tanstack/react-hotkeys-devtools`). All five packages exist on npm (checked 2026-11-22) and go in `devDependencies` with exact pins. The whole block renders only under `import.meta.env.DEV`, and the devtools Vite plugin strips it from production builds. WP0 acceptance greps `dist/` for each panel's name.

Prerender `/` and `/about` only: `tanstackStart({ prerender: { enabled: true, crawlLinks: false, autoStaticPathsDiscovery: false }, pages: [{ path: '/' }, { path: '/about' }] })`. These names are checked against `@tanstack/start-plugin-core` 1.169.7 `schema.d.ts`. `autoStaticPathsDiscovery` defaults to `true`, so it is turned off to keep the list exact.

**Server functions.** The full list is in `src/server/fns/*.ts`. Each is written exactly as:

```ts
export const getHottest = createServerFn({ method: 'GET' })
  .validator(HottestInput)            // zod schema; 1.169.7 names this `.validator`, there is no `.inputValidator`
  .handler(async ({ data }) => {
    setResponseHeader('Cache-Control', 'public, max-age=300, s-maxage=3600')
    return hottest(db(), data)        // async, typed return; the type is exported from src/server/types.ts
  })
```

`createServerFn` comes from `@tanstack/react-start`, `setResponseHeader` and `setResponseStatus` from `@tanstack/react-start/server`. `db()` comes from `src/server/db/client.ts`, which is the only file that knows where the database lives:

```ts
import '@tanstack/react-start/server-only'
import { env } from 'cloudflare:workers'
export const db = (): D1Database => env.DB
```

This is the documented way to reach bindings from Start server code on Workers (`import { env } from 'cloudflare:workers'`). It works the same under `pnpm dev`, because the Cloudflare Vite plugin runs the SSR environment in workerd with a local D1. During SSR the `Cache-Control` header lands on the HTML response, which is fine because data changes at most a few times a day. `stale-while-revalidate` is gone because the Workers Cache API ignores it (§3 Edge caching). Fns that answer the "no data" state (§8) set status 503 and `Cache-Control: no-store` instead.

**Server-only boundary.** `src/server/db/client.ts` and every file in `src/server/queries/` and `src/server/ingest/` start with `import '@tanstack/react-start/server-only'`. Start's import protection then fails the client build if one of them is reached from client code (files named `*.server.*` get the same treatment by default). `src/server/fns/*.ts` do not carry the marker, because routes import them; they reach the DB only inside `.handler()`, which the Start compiler strips from the client bundle. Routes and components never import `#/server/db`, `#/server/queries` or `#/server/ingest`, and nothing outside `src/server/db/client.ts` and `src/server.ts` imports `cloudflare:workers`. Ingest code never imports `client.ts`: it takes the `D1Database` as an argument, so the dev seed scripts (§3) can call it from plain Node with a local binding. The marker resolves to an empty module under plain Node, so those scripts still run.

| Fn | Input | Returns |
|---|---|---|
| `getRegionStatus` | `{region}` | `{hasData, updatedAt, fetchedAt, firstDay, lastDay, days}`, read from `imports` only (a few thousand rows), never from the snapshot tables. `hasData` is "at least one `imported` region row". `updatedAt`/`fetchedAt` come from the newest one. `firstDay`, `lastDay` and `days` (distinct scan days) count only the last 90 days |
| `getImportLog` | `{limit ≤ 50}` (default 20) | `{fetchedAt, updatedAt, region, kind, realm, rows, status, reason, sha: first 12 hex chars}[]`, newest first. No URLs, R2 keys or file contents |
| `getHottest` | `{region, by:'gold'\|'traded', limit≤100}` | `HotRow[]`: id, name, mv, hist, asp, saleRate, spd, goldVolume, vsHist, d1 (nullable) |
| `getMovers` | `{region, by:'price'\|'sales', metric:'vs_hist'\|'d1'\|'d7', dir:1\|-1}`. The input schema rejects `by:'sales'` with `vs_hist` | `{rows: MoverRow[] (≤10, fetched once per side), available: {d1: boolean, d7: boolean, d7From: day}}`. `MoverRow` is id, name, mv, hist, spd, `change` (the ratio being ranked), plus `from`/`to` (the two values compared: copper for price, units/day for sales) |
| `getMarketMap` | `{region}` | top 100 `HotRow` by gold volume |
| `searchItems` | `{region, q (1–64)}` | ≤8 `{id, name, mv, spd}` for the palette |
| `listItems` | `{region, q, sort, dir, page, realm?, faction?}` | `{rows, total}`. With a realm, rows add `realmMv, minBuyout` |
| `getItem` | `{region, itemId, realm?, faction?}` | `{item (nullable), current (nullable), lastSeenDay, regions: RegionCell[4], realm (nullable)}`. `current` is the item's latest snapshot in this region within the last 90 days, and is null if the region hasn't had it in that window. `lastSeenDay` is that snapshot's day. `item` is null when no `items` row exists |
| `getItemHistory` | `{region, itemId, realm?, faction?}` (no range: it always returns the full 90 days and the cards filter) | `ItemHistory`: `{points: {day, mv, hist, asp, spd}[] (≤90), others: {region, points: {day, mv}[]}[] (the other 3 regions, ≤90 each), realm: null \| {daily: {day, mv, minBuyout}[] (≤90, last scan per UTC day), scans: {t, mv}[] (≤720, every scan in 90 days)}, firstDay}` |
| `getHeatmap` | `{region, n: 10\|25\|50}` | `HeatmapResult`: `{rows: HeatRow[] (≤50), regionsWithData: Region[]}`. `HeatRow` is `HotRow` plus `cells: Record<Region, HeatCell>` and `spread` (nullable). `HeatCell` is `{mv, hist, index (nullable)}`, or null when that region's latest day doesn't list the item |
| `getDailyChange` | `{region, n}` | `DailyChange`: `{available: false, days, from}` (`from` = firstDay + 6), or `{available: true, cols: day[] (≤14), rows: {id, name, d1: (number\|null)[]}[] (≤50)}` |

`getHeatmap` and `getDailyChange` live in `src/server/fns/heatmap.ts` and share `HeatmapInput = z.object({ region: Region, n: HeatmapN })`. `getHeatmap` calls the existing `hottest(db, {region, by: 'gold', limit: n})`, then `crossRegion(db, ids)`, and computes index and spread in `src/lib/heatmap.ts`.

There are no other endpoints. No fn returns more than 100 distinct items, the daily grid tops out at 50 × 14 values, and per-item history covers one item and at most 90 days. This follows the TSM terms.

---

## 3. Data model, ingest, SQL

### Schema (`migrations/0001_init.sql`)

Schema changes go through `wrangler d1 migrations` only. `migrations/` sits at the repo root (the default `migrations_dir`), applied state is tracked in D1's `d1_migrations` table, and each change is a new numbered file from `wrangler d1 migrations create credit-sylvanas-prices <message>`. Nothing runs DDL at request time. D1 manages journaling, so the old `PRAGMA journal_mode / synchronous / busy_timeout` lines are gone.

```sql
-- provenance: one row per fetch attempt (CONTEXT "Provenance"). Never deleted.
CREATE TABLE imports (
  id INTEGER PRIMARY KEY,
  region TEXT NOT NULL CHECK (region IN ('us','eu','kr','tw')),
  kind TEXT NOT NULL CHECK (kind IN ('region','realm')),
  realm TEXT,                                                      -- '{slug}-{faction}', NULL for region files
  source_url TEXT NOT NULL, r2_key TEXT, etag TEXT,
  updated_at INTEGER,                                              -- TSM scan time, unix s
  fetched_at INTEGER NOT NULL,                                     -- unix s
  rows INTEGER NOT NULL DEFAULT 0, sha256 TEXT,                    -- of the raw (ungzipped) file
  status TEXT NOT NULL CHECK (status IN ('imported','skipped','failed')), reason TEXT
) STRICT;
CREATE INDEX imports_url ON imports (source_url, id DESC);

CREATE TABLE items (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL,
  first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL          -- day numbers
) STRICT;

-- day = floor(updatedAt_unix / 86400): the UTC day of the upstream scan
CREATE TABLE region_snapshots (
  region TEXT NOT NULL CHECK (region IN ('us','eu','kr','tw')),
  day INTEGER NOT NULL, item_id INTEGER NOT NULL,
  market_value INTEGER NOT NULL, historical INTEGER NOT NULL, avg_sale_price INTEGER NOT NULL,
  sale_rate REAL NOT NULL, sold_per_day REAL NOT NULL, updated_at INTEGER NOT NULL,   -- unix s
  import_id INTEGER NOT NULL REFERENCES imports (id),              -- deliberately unindexed: fewer writes
  PRIMARY KEY (region, day, item_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX region_snapshots_item ON region_snapshots (item_id, region, day);

-- one row per item per realm scan (every few hours), so item detail can draw a weekday x hour heatmap
CREATE TABLE realm_snapshots (
  region TEXT NOT NULL, realm TEXT NOT NULL,
  faction TEXT NOT NULL CHECK (faction IN ('alliance','horde')),
  item_id INTEGER NOT NULL, updated_at INTEGER NOT NULL,           -- unix s of the scan
  day INTEGER NOT NULL,                                            -- floor(updated_at / 86400)
  market_value INTEGER NOT NULL, min_buyout INTEGER NOT NULL,      -- 0 = no listing
  recent INTEGER NOT NULL, historical INTEGER NOT NULL,            -- 0 = unknown
  import_id INTEGER NOT NULL REFERENCES imports (id),
  PRIMARY KEY (region, realm, faction, item_id, updated_at)
) STRICT, WITHOUT ROWID;
-- latest-scan reads (browse, realm prices)
CREATE INDEX realm_snapshots_scan ON realm_snapshots (region, realm, faction, updated_at);
```

- `src/server/db/client.ts` exports `db()`, which returns `env.DB` (§2). Every query function in `src/server/queries/` is `async (db: D1Database, args) => rows` and uses `db.prepare(sql).bind(...).all<T>()` or `.first<T>()`. D1 binds positionally, so the `:name` placeholders in this section are for reading only: each query file writes `?1`, `?2` and binds in that order.
- Retention: none. No table is ever pruned and ingest never sends `DELETE` (CONTEXT). The 90-day limit is a read rule: every query that touches the snapshot tables filters to `day >= :cur - 89` (or `:today - 89`, or `updated_at >= :now - 90 * 86400` for realm rows), and `src/server/queries/*.test.ts` seeds a day-91 row for each query and asserts it never comes back.
- Size: about 7,800 items per region file (us and eu checked on 2026-11-22), so 4 regions add about 11.4M region rows a year, roughly 1.2 GB with the index. That uses the 5 GB included storage in about 4 years and the 10 GB per-database cap in about 8. A realm-faction scanned 8 times a day adds about 20M rows a year on its own, so realms, not regions, are what reaches the cap first (Row-write budget, below).
- Item names: only `us` and `eu` overwrite `items.name`. `kr` and `tw` names are inserted only for ids never seen before.

### Ingest (`src/server/ingest/`: `csv.ts`, `archive.ts`, `ingest.ts`, `jobs.ts`)

`updatedAt` in the CSV is an **ISO-8601 string** (the fixtures show `2026-11-20T08:54:05Z`). Parse it with `Date.parse` and store unix seconds.

`runIngest(db: D1Database, archive: R2Bucket, fetchFn: typeof fetch, opts: { kind: 'region' | 'realm', now: number })` is the one entry point. The scheduled handler, the tests and the dev seed script all call it. Ingest code may import only relative `.ts` paths (with the `.ts` extension), `zod` and the `@tanstack/react-start/server-only` marker. No `#/` alias and no `cloudflare:workers`, because the seed script runs it under plain Node.

1. Jobs: `kind: 'region'` builds the four region files. `kind: 'realm'` builds `realm/{slug}-{faction}` for each `realms.ts` entry and each faction, and returns at once when `realms.ts` is empty. Jobs run one after another and each runs in isolation.
2. Read the newest `imports` row for the URL that has an `etag`, whatever its status. Fetch with `If-None-Match: etag` and `AbortSignal.timeout(60_000)`. Taking the ETag from failed and skipped rows too is what keeps a broken or unchanged file from being downloaded again on every realm run (TSM term 4).
   - 304 gives `skipped`, reason "not modified".
   - 404 gives `failed`, reason "no such file". This is normal for the bucket.
   - Any other non-200 gives `failed`.
   - Every 200 stores the response `ETag` on its `imports` row, whatever happens next.
3. The header line must equal one of these exactly, or the job fails loudly:
   - region: `itemId,name,marketValue,historical,avgSalePrice,saleRate,soldPerDay,updatedAt`
   - realm: `itemId,name,marketValue,minBuyout,recent,historical,updatedAt`
4. Parse rows with a quote-aware parser (names contain commas and `""` escapes). Check each row with zod: id is a positive int, prices are ints in `0 ≤ x < 1e11`, rates are finite and `≥ 0`. Bad rows are skipped. More than 1% bad rows fails the job.
5. File-level checks, any of which fails the job:
   - every row has the same `updatedAt`
   - the `updatedAt` is ≥ 2024-01-01 and ≤ now + 1h. This rejects the 1970 realm fixture.
   - the row count is ≥ 50% of the last `imported` row's count for the URL
6. If `updatedAt` equals the last `imported` row's `updated_at`, record `skipped` with reason "same updatedAt" and write nothing else.
7. Archive the raw file to R2 (`archive.ts`), only now that `updatedAt` is new. Key: `forever/{region}/region/items/{updatedAt}.csv.gz` or `forever/{region}/realm/{slug}-{faction}/items/{updatedAt}.csv.gz`, with `updatedAt` as the ISO string from the CSV. Gzip into a buffer first, `await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()`, because `R2Bucket.put` throws on a stream of unknown length. Put it with `httpMetadata: { contentType: 'application/gzip' }` and no `contentEncoding`, so a later `get` returns the gzip bytes untouched. The SHA-256 (`crypto.subtle.digest`) is of the raw text. A failed put fails the job before anything reaches D1. The bucket has no public access and no route serves it.
8. Write the whole file in one `db.batch([...])`. D1 runs a batch as one SQL transaction, so a failure rolls the file back and the last good data stays. Never send `BEGIN`/`COMMIT` yourself. The batch holds, in order: the `imports` insert (status `imported`, with R2 key, ETag, row count and hash), the `items` upserts, then the snapshot upserts (`ON CONFLICT DO UPDATE`, so a later scan on the same day wins for regions). Snapshot statements set `import_id` to `(SELECT max(id) FROM imports)`, which inside the transaction is the row the batch just inserted (`INTEGER PRIMARY KEY` without `AUTOINCREMENT` always assigns max + 1). On a rejected batch the `imported` row rolls back with it, and a `failed` row with the error as reason (and the R2 key, since the object exists) goes in as its own statement.
   - D1 allows at most 100 bound parameters per statement, so multi-row `VALUES` lists are out (a region row has 10 columns, so only 10 rows would fit). Rows go in as one JSON text parameter instead, read with `json_each`, in chunks of 1,000 rows (about 75 KB of JSON, under both the 2 MB value cap and the 100 KB statement-text cap, which applies to the SQL and not to bound values). A region file is then 1 import statement plus about 8 item statements plus 8 snapshot statements in a single batch. The batch counts as one of the 1,000 queries a Worker invocation may make, but the 30 s query-duration limit applies to the whole batch, so the 2,500-row test also asserts the batch for a full 7,800-row file finishes well under that on Miniflare.
   ```sql
   INSERT INTO region_snapshots (region, day, item_id, market_value, historical, avg_sale_price, sale_rate, sold_per_day, updated_at, import_id)
   SELECT ?1, ?2, json_extract(j.value, '$[0]'), json_extract(j.value, '$[1]'), json_extract(j.value, '$[2]'),
          json_extract(j.value, '$[3]'), json_extract(j.value, '$[4]'), json_extract(j.value, '$[5]'), ?3,
          (SELECT max(id) FROM imports)
   FROM json_each(?4) AS j WHERE true          -- WHERE true: SQLite needs it before ON CONFLICT on INSERT…SELECT
   ON CONFLICT (region, day, item_id) DO UPDATE SET
     market_value = excluded.market_value, historical = excluded.historical, avg_sale_price = excluded.avg_sale_price,
     sale_rate = excluded.sale_rate, sold_per_day = excluded.sold_per_day, updated_at = excluded.updated_at,
     import_id = excluded.import_id;
   ```
   Realm rows use the same shape with `ON CONFLICT DO NOTHING`, since each scan has its own `updated_at`.
9. Nothing is deleted afterwards. There is no prune step and no `DELETE` anywhere under `src/server/ingest/` (a test greps for it).

**Schedule.** Two Cron Triggers, both in UTC, declared in `wrangler.jsonc` (§3 Deployment) and exported as constants from `src/server/ingest/jobs.ts`:

| Cron | Constant | Runs | Why |
|---|---|---|---|
| `50 * * * *` (hourly, owner decision 2026-11-23) | `REGION_CRON` | `runIngest(db, archive, fetch, { kind: 'region' })` | CONTEXT fixes region ingest at once a day, after the region files update. The fixtures show eu at 00:22Z and us at 08:54Z, and the four region files are expected to have landed by 18:30Z (kr and tw are unverified, see the stale rule in §8). One run a day means each region file is downloaded at most once per update by construction |
| `15 */3 * * *` | `REALM_CRON` | `runIngest(db, archive, fetch, { kind: 'realm' })` | Realm files update every few hours, and the hourly heatmap needs every scan. The ETag rule in step 2 keeps it to one download per update. Exits before any fetch when `realms.ts` is empty, which is how it ships |

Request handlers never fetch TSM.

`src/server.ts` is the custom server entry, the pattern Cloudflare documents for adding Cron Triggers to TanStack Start. `wrangler.jsonc` `main` points at it instead of `@tanstack/react-start/server-entry`:

```ts
import handler from '@tanstack/react-start/server-entry'
import { runScheduled } from './server/ingest/jobs.ts'
import { cachedFetch } from './server/edge-cache.ts'

export default {
  fetch: (request, env, ctx) => cachedFetch(request, ctx, () => handler.fetch(request)),
  // awaited, not waitUntil: a rejection then marks the cron run as failed in the dashboard
  scheduled: async (controller, env) => { await runScheduled(controller, env.DB, env.ARCHIVE) },
} satisfies ExportedHandler<Env>
```

`handler.fetch(request)` matches the `ServerEntry` type in `@tanstack/react-start/server-entry` 1.169.7 (`fetch: (request, opts?) => Response | Promise<Response>`).

`runScheduled` lives in `jobs.ts` so tests can call it without importing the Start entry:

```ts
export async function runScheduled(controller: ScheduledController, db: D1Database, archive: R2Bucket, fetchFn = (u: RequestInfo, i?: RequestInit) => fetch(u, i)) {
  const kind = controller.cron === REGION_CRON ? 'region' : controller.cron === REALM_CRON ? 'realm' : null
  if (!kind) throw new Error(`Unknown cron ${controller.cron}`)   // fail loudly if wrangler.jsonc drifts
  return runIngest(db, archive, fetchFn, { kind, now: controller.scheduledTime })
}
```

The default `fetchFn` wraps the global, because passing the bare `fetch` around can lose its receiver in workerd.

`controller.cron` is the exact expression string that fired, so the strings in `wrangler.jsonc` and `jobs.ts` must match character for character. `scripts/wrangler-config.test.ts` (Node project, since the Workers pool has no real file system) reads `wrangler.jsonc` as text and asserts both constants appear in its `crons` array. A scheduled run may take up to 15 minutes of wall time and 30 s of CPU by default on Workers Paid. Parsing, hashing, gzipping and batching four 560 KB files stays far below that, so `limits.cpu_ms` is left unset. Waiting on fetch, R2 and D1 is wall time, not CPU.

To fire it locally, run `pnpm dev` and request `http://localhost:3000/cdn-cgi/local/scheduled?cron=30+19+*+*+*` (spaces as `+`, the path Cloudflare's TanStack Start guide documents). That fetches the real TSM files, which is allowed (once per update, with ETags), but day-to-day development uses the seed script below instead.

### Local development data

Local D1 and the local R2 bucket live in `.wrangler/state` (gitignored). `pnpm dev` (the Cloudflare Vite plugin) and Wrangler's `getPlatformProxy()` both read the same local store, so a Node script can fill the database the dev server shows.

- `pnpm db:migrate:local` runs `wrangler d1 migrations apply credit-sylvanas-prices --local`. `pnpm db:migrate:remote` is the same with `--remote`, and only a human runs it.
- `pnpm db:seed [dir]` runs `node scripts/seed-local.ts`. It loads CSV files from a local directory (default `./.seed`, gitignored) through the real `runIngest`, with a fetch stub that maps `forever/{region}/region/items.csv` to `{dir}/forever_{region}_region_items.csv` and `forever/{region}/realm/{slug}-{faction}/items.csv` to `{dir}/forever_{region}_{slug}-{faction}_items.csv`. A missing file answers 404, which ingest already records as "no such file". Running it twice is a no-op, because the second run sees the same `updatedAt`. Real us and eu files from 2026-11-22 are in `/private/tmp/claude-501/-Users-itrulia-Documents-worgen-of-booty-bay/9654210b-e18e-4732-9456-a1d7bff0aeba/scratchpad/tsm/`; copy them to `.seed/` once and TSM never gets re-downloaded during development.
- `pnpm db:synth` runs `node scripts/seed-synthetic.ts`, a dev-only generator of fake history. For each region with a stored day `D`, it writes days `D−89 … D−1` with `INSERT OR IGNORE`, so real rows always win. Values come from the real day-`D` row, walked backwards with a deterministic jitter: a mulberry32 PRNG seeded from `(region, itemId)`, a ±3% daily random walk clamped to ±25% of the real value, and a small weekday swing so the heatmaps have something to show. The same input always gives the same database, so screenshots and tests stay stable.

Both scripts get the `DB` and `ARCHIVE` bindings from `getPlatformProxy<Env>({ remoteBindings: false })`, so they can only ever reach the local stores. `db:synth` writes nothing to R2. For each synthetic region day it inserts one `imports` row (status `imported`, kind `region`, `updated_at` on that day, reason "synthetic (dev only)") and points that day's rows at it, because `getRegionStatus` counts days from `imports`. The option defaults to `true` in wrangler 4.166, so leaving it out is a bug, and `guard.test.ts` asserts it is passed. `getPlatformProxy` persists to `.wrangler/state/v3`, the same place `wrangler` and the Vite plugin use. Both scripts also exit with an error if `--remote` is anywhere in `argv`, if `CI` is set, or if the D1 binding in `wrangler.jsonc` carries `"remote": true`. `scripts/guard.test.ts` covers the three refusals. There is no `--remote` path to add later: synthetic rows must never reach production.

### Edge caching

Data changes at most a few times a day, so SSR pages and GET server-fn responses are cached at the edge. Cloudflare does not cache a Worker's own responses on the strength of a `Cache-Control` header alone, so `src/server/edge-cache.ts` wraps the Start handler with the Workers Cache API:

- Only `GET`, only status 200, only responses whose `Cache-Control` contains `public`, and never a response with `Set-Cookie`.
- Key: the full request URL (server-fn GETs carry their input in the query string, so each input caches separately).
- Hit: return `caches.default.match(request)`. Miss: call the handler and `ctx.waitUntil(caches.default.put(request, response.clone()))`.
- The header the fns set (`public, max-age=300, s-maxage=3600`) decides the lifetime: browsers keep 5 minutes, the edge keeps an hour, so a fresh ingest shows up within an hour everywhere.

The Cache API is per data center and only does anything on a custom domain, so cache behaviour is checked there, not on `workers.dev`. Ingest does not purge: `caches.default.delete` only reaches one data center, and the one-hour TTL already bounds staleness. `/` and `/about` are prerendered and served as static assets, so they skip the Worker entirely.

### Deployment

The target is Cloudflare Workers on the Workers Paid plan ($5/month). Paid limits that matter here: 10 GB per D1 database, 50M rows written a month included, 30 s CPU per invocation by default, 15 minutes wall time for a cron run, 1,000 D1 queries per invocation.

`wrangler.jsonc` (WP0):

```jsonc
{
  "$schema": "node_modules/wrangler/config-schema.json",
  "name": "credit-sylvanas",
  "account_id": "32006b4321f1adae9bd7099cdf135350",
  "main": "src/server.ts",
  "compatibility_date": "2026-11-01",
  "compatibility_flags": ["nodejs_compat"],
  "observability": { "enabled": true },
  "upload_source_maps": true,
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "credit-sylvanas-prices",
      // placeholder until a human runs `wrangler d1 create credit-sylvanas-prices` and pastes the id here
      "database_id": "00000000-0000-0000-0000-000000000000",
      "migrations_dir": "migrations"
    }
  ],
  // private raw-CSV archive (CONTEXT). A human runs `wrangler r2 bucket create credit-sylvanas-tsm-archive` once.
  "r2_buckets": [{ "binding": "ARCHIVE", "bucket_name": "credit-sylvanas-tsm-archive" }],
  "triggers": { "crons": ["50 * * * *", "15 */3 * * *"] }
}
```

The placeholder id works for local dev, where it only names the local store. `wrangler deploy` fails until the real id is in place, which is the intended stop. The R2 bucket gets no custom domain and public `r2.dev` access stays off.

`vite.config.ts` follows TanStack's official Cloudflare template. `nitro` is removed from `package.json` and from the config, and the Cloudflare plugin sits before `tanstackStart()`:

```ts
plugins: [
  devtools(),
  cloudflare({ viteEnvironment: { name: 'ssr' } }),
  tailwindcss(),
  tanstackStart({ /* prerender config from §2 */ }),
  viteReact(),
]
```

`package.json` scripts: `"deploy": "pnpm run build && wrangler deploy"`, `"cf-typegen": "wrangler types"`, plus the `db:*` scripts above. `devDependencies` gain `@cloudflare/vite-plugin`, `wrangler` and `@cloudflare/vitest-plugin`. `pnpm.onlyBuiltDependencies` gains `workerd` and `sharp`, as in the template. `"engines": { "node": ">=22.18" }` stays, because the seed scripts run `.ts` directly with Node's type stripping.

Types: `pnpm cf-typegen` writes `worker-configuration.d.ts` (the `Env` interface with `DB: D1Database` and `ARCHIVE: R2Bucket`, plus the workerd runtime types). It is committed so `pnpm typecheck` works on a fresh clone, regenerated after every `wrangler.jsonc` change, and never edited by hand. `tsconfig.json` includes it and keeps `"types": ["vite/client", "node"]` for the scripts.

Env files: the committed `.env` holds public values only (`CLOUDFLARE_ACCOUNT_ID`). Secrets go in gitignored files: `CLOUDFLARE_API_TOKEN` in `.env.local` for a developer and `.env.prod` for a deploy machine, and Worker runtime secrets (none yet) in `.dev.vars` locally and `wrangler secret put` remotely. `.gitignore` already covers `.env.*`, `.dev.vars*` and `.wrangler`. WP0 adds `.seed/` and drops the stale `data/` and `.nitro` lines.

Moving off Cloudflare touches only two places: the db client (`src/server/db/client.ts`, swapped for another async SQLite driver with the same `prepare/bind/all/first/run/batch` subset) and the entry and config (`src/server.ts`, `wrangler.jsonc`, the plugin line in `vite.config.ts`). The archive is passed into `runIngest` by the entry, so a new host hands in any object with R2's `put(key, ArrayBuffer, options)` shape. Routes, server fns, queries and ingest never change.

Row-write budget: one region update writes about 7,800 snapshot rows plus their index entries plus 7,800 item upserts. Four regions once a day come to roughly 3M rows written a month, about 6% of the included 50M. Realm scans are the expensive part: each realm-faction adds about items × 8 scans × 30 days × 2 (row, scan index), around 3.4M writes a month and 20M stored rows a year for a 7,000-item realm-faction. Since nothing is deleted, a handful of realms reaches the 10 GB cap within a few years. Whoever adds realms to `realms.ts` checks D1 storage and writes in the dashboard after the first week and raises it with the owner before adding a second one.

Row-read budget: the snapshot tables grow forever, so every read must start from a primary-key or index prefix that pins `region` and a day range (or `item_id` and a day range). `getRegionStatus` reads `imports` only. A query that scans a whole snapshot table is a bug even if it is fast on a seeded DB.

### Cloudflare gotchas

- D1 has no client-side transactions. Atomic writes go through `db.batch()`; `BEGIN`, `COMMIT` and `SAVEPOINT` are never sent.
- 100 bound parameters per statement, 100 KB of SQL text per statement, 1,000 queries per invocation (a batch counts once). Ingest uses `json_each` chunks for exactly this reason. Do not "simplify" it back into a per-row loop.
- `INSERT … SELECT … ON CONFLICT` needs a `WHERE` on the `SELECT` (`WHERE true`), or SQLite parses `ON` as a join constraint.
- D1 binds positionally (`?1`, `?2`). Named `:params` in this doc are for reading only.
- `import { env } from 'cloudflare:workers'` exists only in workerd. Keep it in `src/server/db/client.ts` and `src/server.ts`. Tests get it from the Cloudflare Vitest plugin; Node scripts use `getPlatformProxy()`.
- The Cloudflare Vite plugin must come before `tanstackStart()`, and `viteEnvironment: { name: 'ssr' }` is what makes the SSR environment run in workerd.
- The Cache API ignores `stale-while-revalidate`, is per data center, and is a no-op off a custom domain.
- Cron expressions are UTC, and `controller.cron` must match `wrangler.jsonc` exactly (enforced by `scripts/wrangler-config.test.ts`).
- Build output is `dist/` (client assets and the Worker bundle), not `.output/`.

### Tests

Server code (`src/server/**`, `src/server.ts`) runs on real D1 in Miniflare through `@cloudflare/vitest-plugin`. The older `@cloudflare/vitest-pool-workers` was checked first and rejected: its latest release (0.23.0) declares `vitest ^4.1.0` as a peer and this repo is on vitest 5.1. `@cloudflare/vitest-plugin` 1.9.0 declares `vitest ^4.1.0 || ^5.0.0` and is the package Cloudflare's docs now recommend, so no node:sqlite adapter is needed and tests exercise the same SQL engine as production.

`vitest.config.ts` defines two projects:
- `server`: `include: ['src/server/**/*.test.ts']`, plugin `cloudflareTest(async () => ({ miniflare: { compatibilityDate: '2026-11-01', compatibilityFlags: ['nodejs_compat'], d1Databases: ['DB'], r2Buckets: ['ARCHIVE'], bindings: { TEST_MIGRATIONS: await readD1Migrations('migrations') } } }))`, and a setup file `src/server/test/apply-migrations.ts` that calls `applyD1Migrations(env.DB, env.TEST_MIGRATIONS)` (`applyD1Migrations` from `cloudflare:test`, `env` from `cloudflare:workers`; the `cloudflare:test` types come from `@cloudflare/vitest-plugin/types`, added to the test files' tsconfig `types`). Both function names and the `remoteBindings` option (Local development data, above) were checked in the published 1.9.0 and wrangler 4.166.0 type files. The project configures Miniflare directly instead of pointing at `wrangler.jsonc`, because `wrangler.jsonc`'s `main` pulls in the Start entry, which needs the Start Vite plugin that crashes Vitest (the reason `vitest.config.ts` is separate today). `src/server/test/reset.ts` exports a `beforeEach` that deletes every row from the four tables in one batch, so tests never depend on storage isolation between files.
- `web`: everything else (`src/lib`, `src/components`, routes, `scripts/*.test.ts`) in the existing Node environment, with no Workers runtime.

Ingest cases: header mismatch fails; 1970 `updatedAt` rejected; unchanged `updatedAt` gives `skipped` and writes no R2 object; a 304 gives `skipped`; after a `failed` 200, the next run sends that response's ETag in `If-None-Match`; a batch that fails on its last statement (a row that breaks a `CHECK`) leaves the earlier data untouched, rolls back its `imported` row and records a `failed` one; an imported file's R2 object exists at the documented key and gunzips to the exact bytes whose SHA-256 is on the `imports` row; every snapshot row's `import_id` points at that row; a quoted comma in a name parses; the second-day upsert; a 2,500-row file lands in three chunks in one batch; a 100-day run keeps all 100 days in D1; `kind: 'realm'` with an empty `realms.ts` makes no fetch call. Use a stub `fetch`. `runScheduled` gets one test through `createScheduledController({ cron: REGION_CRON })` (from `cloudflare:test`) with a stub fetch, and one asserting an unknown cron throws. `src/server.ts` itself is two lines of wiring and is covered by the dry-run deploy and the local `/cdn-cgi/local/scheduled` check in WP0.

### Metric SQL (`src/server/queries/*.ts`)

These are async `(db: D1Database, args) => Promise<rows>` functions, each tested on Miniflare D1. Values are copper. `:cur = (SELECT max(day) FROM region_snapshots WHERE region=:region)`.

**Liquidity gate**, used by Hottest, the mover bars and the market map:
```sql
s.sold_per_day >= 0.5 AND s.sale_rate >= 0.05 AND s.avg_sale_price > 0
AND s.avg_sale_price <= 5 * max(s.market_value, s.historical)
```

**Hottest / market map.** `by='traded'` changes the `ORDER BY` to `s.sold_per_day DESC`. The market map uses `by='gold'` with `LIMIT 100`.
```sql
SELECT s.item_id, i.name, s.market_value, s.historical, s.avg_sale_price, s.sale_rate, s.sold_per_day,
       CAST(s.sold_per_day * s.avg_sale_price AS INTEGER) AS gold_volume,
       (s.market_value - s.historical) * 1.0 / NULLIF(s.historical, 0)      AS vs_hist,
       (s.market_value - p.market_value) * 1.0 / NULLIF(p.market_value, 0)  AS d1
FROM region_snapshots s JOIN items i ON i.id = s.item_id
LEFT JOIN region_snapshots p ON p.region = s.region AND p.item_id = s.item_id
  AND p.day = (SELECT max(day) FROM region_snapshots WHERE region = :region AND day < :cur AND day >= :cur - 3)
WHERE s.region = :region AND s.day = :cur AND <liquid> AND s.sold_per_day * s.avg_sale_price >= 10000
ORDER BY gold_volume DESC LIMIT :limit;
```

**Movers** (feeds the Biggest increase and Biggest decrease bars). `vs_hist` is always available for price. `d1` compares against the previous snapshot no more than 3 days back. `d7` compares against a snapshot 7 to 9 days back. `:dir` is 1 for the increase chart and -1 for the decrease chart. `by='sales'` ranks the relative change in `sold_per_day` (popularity) and requires the earlier value to be at least 1 unit a day, so an item going from 0.1 to 2 sales doesn't top the chart at +1,900%.
```sql
WITH cur AS (SELECT max(day) d FROM region_snapshots WHERE region = :region),
     prv AS (SELECT max(day) d FROM region_snapshots WHERE region = :region AND day < (SELECT d FROM cur) AND day >= (SELECT d FROM cur) - 3),
     wk  AS (SELECT max(day) d FROM region_snapshots WHERE region = :region AND day BETWEEN (SELECT d FROM cur) - 9 AND (SELECT d FROM cur) - 7),
     m AS (
  SELECT s.item_id, i.name, s.market_value, s.historical, s.sold_per_day,
         p.market_value AS p_mv, w.market_value AS w_mv, p.sold_per_day AS p_spd, w.sold_per_day AS w_spd,
         (s.market_value - s.historical) * 1.0 / s.historical                AS vs_hist,
         (s.market_value - p.market_value) * 1.0 / NULLIF(p.market_value, 0)  AS d1,
         (s.market_value - w.market_value) * 1.0 / NULLIF(w.market_value, 0)  AS d7,
         CASE WHEN p.sold_per_day >= 1 THEN (s.sold_per_day - p.sold_per_day) / p.sold_per_day END AS d1_sales,
         CASE WHEN w.sold_per_day >= 1 THEN (s.sold_per_day - w.sold_per_day) / w.sold_per_day END AS d7_sales
  FROM region_snapshots s JOIN items i ON i.id = s.item_id
  LEFT JOIN region_snapshots p ON p.region = s.region AND p.day = (SELECT d FROM prv) AND p.item_id = s.item_id
  LEFT JOIN region_snapshots w ON w.region = s.region AND w.day = (SELECT d FROM wk)  AND w.item_id = s.item_id
  WHERE s.region = :region AND s.day = (SELECT d FROM cur)
    AND s.market_value >= 100 AND s.historical >= 100
    AND s.sold_per_day >= 1 AND s.sold_per_day * s.avg_sale_price >= 10000
    AND s.market_value BETWEEN s.historical / 20 AND s.historical * 20)
SELECT * FROM m
WHERE <change> IS NOT NULL AND <change> * :dir > 0.005
ORDER BY <change> * :dir DESC
LIMIT 10;
```
`<change>` is one column name picked from a TS whitelist, never from input: `{ price: { vs_hist: 'vs_hist', d1: 'd1', d7: 'd7' }, sales: { d1: 'd1_sales', d7: 'd7_sales' } }`. The `> 0.005` floor keeps a flat item out of both charts, so a quiet day shows fewer than 10 bars instead of padding with near-zero rows. `from`/`to` in `MoverRow` come from the matching pair (`historical` or `p_mv`/`w_mv` to `market_value`, or `p_spd`/`w_spd` to `sold_per_day`). `available.d1` is `prv` IS NOT NULL. `available.d7` is `wk` IS NOT NULL. `d7From` is `firstDay + 7`.

**Search** (palette and `listItems` `q`). An all-digit `q` matches the id exactly. Otherwise split into ≤5 tokens, escape `% _ \`, and AND the tokens together:
```sql
SELECT i.id, i.name, s.market_value, s.sold_per_day
FROM items i LEFT JOIN region_snapshots s ON s.region = :region AND s.day = :cur AND s.item_id = i.id
WHERE i.name LIKE :t1 ESCAPE '\' [AND i.name LIKE :tN ESCAPE '\' ...]
ORDER BY (i.name LIKE :prefix ESCAPE '\') DESC, coalesce(s.sold_per_day, 0) DESC, length(i.name)
LIMIT 8;
```
**[R]** Use LIKE, not FTS5. There are about 12k names.

**Browse (`listItems`).** Rows come from `:cur` for the region, joined to items, with the same token filter. The sort comes from a TS whitelist map (`vsHist` maps to `(market_value - historical)*1.0/NULLIF(historical,0)`) and is never interpolated from input. NULLs sort last. `LIMIT 50 OFFSET (page-1)*50`, plus `SELECT count(*)` with the same `WHERE`. With a realm, `LEFT JOIN` the rows of the latest scan for `(region, realm, faction)`: `updated_at = (SELECT max(updated_at) FROM realm_snapshots WHERE region = :region AND realm = :realm AND faction = :faction)`, which the `realm_snapshots_scan` index answers.

**Item history.** Always the full 90-day window, one item. Three reads in one `db.batch` (read-only, so the batch only saves round trips):
```sql
-- this region
SELECT day, market_value, historical, avg_sale_price, sold_per_day
FROM region_snapshots WHERE item_id = :id AND region = :region AND day >= :cur - 89 ORDER BY day;
-- the other regions, market value only
SELECT region, day, market_value FROM region_snapshots
WHERE item_id = :id AND region <> :region AND day >= :cur - 89 AND market_value > 0 ORDER BY region, day;
-- realm scans, only with a realm (PK prefix lookup)
SELECT updated_at, day, market_value, min_buyout FROM realm_snapshots
WHERE region = :region AND realm = :realm AND faction = :faction AND item_id = :id
  AND updated_at >= :now - 90 * 86400 ORDER BY updated_at;
```
In TS, `realm.daily` keeps the last scan of each UTC day and `realm.scans` keeps every scan as `{t, mv}`. Range filtering (`7d` = `cur − 6`, `30d` = `cur − 29`, `90d` = everything) happens in render, in `src/components/item/stats.ts`.

**Cross-region strip.** This uses SQLite's bare-column-with-`max()` behaviour. `:today` is `floor(Date.now() / 86400000)`, bound from TS, so the strip never reaches past 90 days and stays on the `region_snapshots_item` index prefix:
```sql
SELECT region, max(day) AS day, market_value, historical, sold_per_day, updated_at
FROM region_snapshots WHERE item_id = :id AND day >= :today - 89 GROUP BY region;
```
Each cell's index is `mv / median(mv of regions with mv > 0) − 1`, with the median computed in TS.

**Cross-region heatmap** (`src/server/queries/heatmap.ts`). The top N is `hottest` with `by='gold'` and `LIMIT :n`, unchanged. Cells come from each region's latest day, not the item's last-seen day, so a delisted item shows as missing instead of stale. `:ids` is `JSON.stringify(topIds)`, always bound and never interpolated. The query is 4 × N point lookups on the primary key.
```sql
WITH cur AS (SELECT region, max(day) AS d FROM region_snapshots GROUP BY region)
SELECT s.item_id, s.region, s.market_value, s.historical
FROM region_snapshots s JOIN cur ON cur.region = s.region AND s.day = cur.d
WHERE s.item_id IN (SELECT value FROM json_each(:ids)) AND s.market_value > 0;
```
`regionsWithData` is the set of regions in `cur`. In TS, `index = mv / median(mv of regions listing it) − 1` and `spread = (max mv − min mv) / median`. Both are null when fewer than 2 regions list the item. The 60-day grid uses `HotRow.vsHist` and needs no extra query.

**Daily change grid.** Runs only when `days >= 7`, otherwise returns `{available: false, days, from}`. A step counts only when the previous snapshot is at most 3 days back, the same rule as Movers `d1`.
```sql
WITH cur AS (SELECT max(day) d FROM region_snapshots WHERE region = :region),
w AS (
  SELECT item_id, day, market_value,
         LAG(market_value) OVER (PARTITION BY item_id ORDER BY day) AS prev_mv,
         LAG(day)          OVER (PARTITION BY item_id ORDER BY day) AS prev_day
  FROM region_snapshots
  WHERE region = :region AND item_id IN (SELECT value FROM json_each(:ids))
    AND day BETWEEN (SELECT d FROM cur) - 16 AND (SELECT d FROM cur))   -- 14 columns + 3-day lookback
SELECT item_id, day,
       CASE WHEN day - prev_day <= 3
            THEN (market_value - prev_mv) * 1.0 / NULLIF(prev_mv, 0) END AS d1
FROM w WHERE day > (SELECT d FROM cur) - 14 ORDER BY item_id, day;
```
In TS, `cols` is the sorted distinct days, each row's `d1` is aligned to `cols` with null for a missing day, and rows keep the `top` order. D1 tests cover a gap of 4+ days (null), the first snapshot day (no prior value) and an item missing for one day.

**Realm prices**, only when `realms.ts` has entries for the region:
```sql
SELECT realm, faction, max(updated_at) AS updated_at, day, market_value, min_buyout, recent, NULLIF(historical, 0) AS historical
FROM realm_snapshots
WHERE region = :region AND realm = :realm AND faction = :faction AND item_id = :id
  AND updated_at >= :now - 90 * 86400;
```
One statement per configured realm-faction, all in one read-only `db.batch`, so each read is a primary-key prefix lookup. Without `realm` and `faction` in the `WHERE`, the PK can't be used and the read would scan every realm row, which grows forever.

**Outlier and display rules.** Raw values are stored as they arrive. These rules apply at query or display time:

| Case | Rule |
|---|---|
| `avgSalePrice=0` and `soldPerDay=0` | Show "No recent sales". Exclude from volume, movers and the map |
| `saleRate=1` with `soldPerDay=0` | Never gate on `sale_rate` alone |
| `mv/hist` outside 0.2–5 | Add a "Volatile" badge. Exclude from movers past 20× |
| realm `historical=0` | Treat as unknown (NULL) |
| realm `min_buyout=0` | Show "No listings" and grey out the realm market value |

---

## 4. Design tokens, typography, price component

**Meaning of each colour [R].** Oatmilk surfaces and forest ink carry 85 to 95% of every screen. Forest is ink and primary UI. It never means "up" or "good". Price direction uses a muted pair at moderate chroma: brick/rust `--up` means pricier, harbor blue `--down` means cheaper, and direction is always a glyph (▲ ▼ ≈) plus a signed number. Heatmaps use a low-chroma rust ↔ blue diverging scale (`--div-*`). Green never carries direction, because green against red fails for colour-blind users.

**Tomato budget.** `--brand-tomato` (#F2462E) is the pop colour and covers roughly 5 to 15% of any screen, never more. It is used at full strength only for: the primary CTA (`Button variant="pop"`, at most one per screen, text in `--brand-tomato-foreground`), the active-nav marker (a 3px underline under the `aria-current` nav item and region link, and the current region's column header on the Heatmaps page), the single highlighted mark (the #1 row's rank in Hottest, the current-value dot on item card 1), hot/new badges (`Badge variant="pop"`), and the wordmark underline. It never marks direction, never fills a table cell or chart area, and never tints a heatmap. The region categorical palette and the sequential ramp are dropped, because no v1 chart needs them.

**Status colours: direction lives on numbers, status lives in boxes.** Direction is bare coloured text in a data cell. It never fills or tints a container. Status (success, warning, info, destructive) is a `-subtle` box with a `-border`, an icon and a word, or a filled button. It never sits in a table cell or a chart. Hue alone can't keep destructive apart from pricier: raspberry destructive is OKLab ΔE×100 9.7 (light) and 10.0 (dark) from `--up`, under the dataviz floor of 15, so the difference in form does the work. Info is slate rather than harbor blue, so a notice never reads as "cheaper". Success is a yellower green than forest and marks system state only. Tomato is never a status colour.

Token suffixes: the bare token is the solid fill, `-foreground` is text on that fill, `-text` is text or icons on `-subtle`, `--background`, `--card`, `--muted` or `--accent`, `-subtle` is the box fill and `-border` is the box edge. Primary, secondary and destructive also have `-hover` and `-active`. A secondary button always draws a `border-input` edge, because its fill is about 1:1 against the page. Focus uses `--ring`, which is a brighter green than `--primary` so a focused control looks different from a bordered one.

### `src/styles.css`. Replace the whole file with this:

```css
@import 'tailwindcss';
@plugin '@tailwindcss/typography';
@import 'tw-animate-css';

@custom-variant dark (&:is(.dark *));

:root {
  --radius: 0.375rem;

  --background: oklch(0.921 0.025 83.4);      /* #ede4d3 oatmilk */
  --card: oklch(0.962 0.014 85);              /* #f7f2e8 ledger paper */
  --popover: oklch(0.962 0.014 85);
  --muted: oklch(0.885 0.03 83);
  --accent: oklch(0.895 0.03 150);            /* hover/selected wash */

  --foreground: oklch(0.255 0.04 162);        /* #0e291d */
  --card-foreground: var(--foreground);
  --popover-foreground: var(--foreground);
  --accent-foreground: var(--foreground);
  --muted-foreground: oklch(0.47 0.03 140);   /* 6.05:1 on card */

  /* actions */
  --primary: oklch(0.371 0.062 160.8);        /* #1d4a35 forest */
  --primary-hover: oklch(0.325 0.056 161);
  --primary-active: oklch(0.29 0.05 161);
  --primary-foreground: oklch(0.962 0.014 85);
  --secondary: oklch(0.885 0.03 83);          /* always with border-input */
  --secondary-hover: oklch(0.855 0.032 83);
  --secondary-active: oklch(0.825 0.036 83);
  --secondary-foreground: var(--foreground);

  --border: oklch(0.835 0.03 83);
  --border-strong: oklch(0.72 0.035 83);      /* double rule, chart baseline */
  --input: oklch(0.58 0.03 83);               /* >=3:1 control edge */
  --ring: oklch(0.5 0.115 158);               /* brighter than primary: focus != border */

  /* status: boxes and buttons only, always icon + word, never on a price */
  --success: oklch(0.46 0.105 148);
  --success-foreground: oklch(0.962 0.014 85);
  --success-text: oklch(0.44 0.1 148);
  --success-subtle: oklch(0.925 0.04 145);
  --success-border: oklch(0.58 0.09 148);

  --warning: oklch(0.48 0.1 68);              /* ochre, apart from --coin-gold */
  --warning-foreground: oklch(0.962 0.014 85);
  --warning-text: oklch(0.45 0.095 66);
  --warning-subtle: oklch(0.93 0.05 82);
  --warning-border: oklch(0.6 0.11 72);

  --info: oklch(0.44 0.03 225);               /* slate, not harbor blue */
  --info-foreground: oklch(0.962 0.014 85);
  --info-text: var(--info);
  --info-subtle: oklch(0.915 0.012 225);
  --info-border: oklch(0.58 0.025 225);

  --destructive: oklch(0.45 0.16 8);          /* raspberry, not tomato */
  --destructive-hover: oklch(0.4 0.145 8);
  --destructive-active: oklch(0.36 0.13 8);
  --destructive-foreground: oklch(0.962 0.014 85);
  --destructive-text: var(--destructive);
  --destructive-subtle: oklch(0.93 0.028 10);
  --destructive-border: oklch(0.6 0.14 10);

  /* pop: CTA, active-nav marker, one highlighted mark, hot badge. 5-15% of a screen */
  --brand-tomato: oklch(0.641 0.212 31.2);    /* #f2462e marks and pop fills only */
  --brand-tomato-foreground: oklch(0.17 0.03 162);  /* 5.16:1 on tomato, both themes */
  /* direction: muted pair, bare glyph + signed number only */
  --up: oklch(0.49 0.11 40);                  /* brick/rust, pricier */
  --down: oklch(0.48 0.085 245);              /* harbor blue, cheaper */
  --flat: var(--muted-foreground);

  --coin-gold: oklch(0.46 0.1 80);
  --coin-silver: oklch(0.46 0.01 250);
  --coin-copper: oklch(0.46 0.11 45);

  --chart-grid: oklch(0.88 0.022 83);
  --chart-1: var(--primary);                  /* market value */
  --chart-2: var(--muted-foreground);         /* 60-day average, dashed */
  --chart-3: #842d5c;                         /* realm series */
  --chart-4: #46906c;                         /* volume bars, 3.4:1 on card */
  --chart-5: var(--border-strong);
  --chart-baseline: var(--border-strong);

  /* one fixed colour per region (item detail card 2), always paired with a dash pattern and an end label */
  --region-us: #1d4a35; --region-eu: #8a5a00; --region-kr: #842d5c; --region-tw: #1b6b80;

  /* diverging: price vs reference. low-chroma harbor <- oat -> rust. bins +-2/5/15/35% */
  --div-n4: oklch(0.42 0.085 245); --div-n3: oklch(0.52 0.08 245); --div-n2: oklch(0.76 0.05 245);
  --div-n1: oklch(0.86 0.03 245); --div-0: #ece7df;
  --div-p1: oklch(0.86 0.035 40); --div-p2: oklch(0.76 0.06 40); --div-p3: oklch(0.52 0.1 38);
  --div-p4: oklch(0.42 0.1 36);

  --icon-grad: 0;
  --shadow-pop: 0 8px 24px oklch(0.255 0.04 162 / 0.12), 0 1px 2px oklch(0.255 0.04 162 / 0.08);

  --sidebar: var(--card); --sidebar-foreground: var(--foreground);
  --sidebar-primary: var(--primary); --sidebar-primary-foreground: var(--primary-foreground);
  --sidebar-accent: var(--accent); --sidebar-accent-foreground: var(--foreground);
  --sidebar-border: var(--border); --sidebar-ring: var(--ring);
}

.dark {
  --background: oklch(0.195 0.022 162);
  --card: oklch(0.235 0.026 162);
  --popover: oklch(0.235 0.026 162);
  --muted: oklch(0.29 0.025 162);
  --accent: oklch(0.3 0.035 160);

  --foreground: oklch(0.921 0.025 83.4);
  --muted-foreground: oklch(0.73 0.03 100);

  --primary: oklch(0.8 0.085 158);
  --primary-hover: oklch(0.85 0.075 158);
  --primary-active: oklch(0.76 0.085 158);
  --primary-foreground: oklch(0.195 0.022 162);
  --secondary: oklch(0.29 0.025 162);
  --secondary-hover: oklch(0.33 0.028 162);
  --secondary-active: oklch(0.36 0.03 162);

  --border: oklch(0.33 0.025 162);
  --border-strong: oklch(0.42 0.025 162);
  --input: oklch(0.56 0.025 150);
  --ring: oklch(0.88 0.11 150);

  --success: oklch(0.79 0.13 148);
  --success-foreground: oklch(0.195 0.022 162);
  --success-text: oklch(0.81 0.12 148);
  --success-subtle: oklch(0.265 0.045 150);
  --success-border: oklch(0.56 0.08 148);

  --warning: oklch(0.83 0.125 82);
  --warning-foreground: oklch(0.195 0.022 162);
  --warning-text: oklch(0.85 0.11 82);
  --warning-subtle: oklch(0.27 0.04 90);
  --warning-border: oklch(0.56 0.09 80);

  --info: oklch(0.8 0.025 225);
  --info-foreground: oklch(0.195 0.022 162);
  --info-subtle: oklch(0.265 0.018 215);
  --info-border: oklch(0.56 0.025 220);

  --destructive: oklch(0.71 0.145 2);         /* rose, not tomato */
  --destructive-hover: oklch(0.76 0.125 2);
  --destructive-active: oklch(0.66 0.15 2);
  --destructive-foreground: oklch(0.195 0.022 162);
  --destructive-text: oklch(0.74 0.13 2);
  --destructive-subtle: oklch(0.27 0.05 2);
  --destructive-border: oklch(0.58 0.13 2);

  --up: oklch(0.74 0.09 42);
  --down: oklch(0.76 0.07 240);

  --coin-gold: oklch(0.82 0.13 85);
  --coin-silver: oklch(0.8 0.01 250);
  --coin-copper: oklch(0.72 0.12 50);

  --chart-grid: oklch(0.28 0.02 162);
  --chart-3: #ab517f;
  --chart-4: #2f7654;

  --region-us: #8fd3ac; --region-eu: #e0b04a; --region-kr: #e08ab8; --region-tw: #6cc3dc;

  --div-n4: oklch(0.84 0.05 240); --div-n3: oklch(0.74 0.07 242); --div-n2: oklch(0.42 0.06 245);
  --div-n1: oklch(0.33 0.04 245); --div-0: #2a302b;
  --div-p1: oklch(0.33 0.045 38); --div-p2: oklch(0.42 0.07 38); --div-p3: oklch(0.74 0.09 40);
  --div-p4: oklch(0.84 0.07 42);

  --icon-grad: -25;                           /* light-on-dark glyphs look heavier */
  --shadow-pop: 0 8px 24px oklch(0 0 0 / 0.45), 0 0 0 1px var(--border);
}

@theme inline {
  --font-display: 'Newsreader', ui-serif, Georgia, serif;
  --font-sans: 'Atkinson Hyperlegible Next', ui-sans-serif, system-ui, sans-serif;
  --font-mono: 'Atkinson Hyperlegible Mono', ui-monospace, 'SF Mono', Menlo, monospace;
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --color-card: var(--card);
  --color-card-foreground: var(--card-foreground);
  --color-popover: var(--popover);
  --color-popover-foreground: var(--popover-foreground);
  --color-primary: var(--primary);
  --color-primary-hover: var(--primary-hover);
  --color-primary-active: var(--primary-active);
  --color-primary-foreground: var(--primary-foreground);
  --color-secondary: var(--secondary);
  --color-secondary-hover: var(--secondary-hover);
  --color-secondary-active: var(--secondary-active);
  --color-secondary-foreground: var(--secondary-foreground);
  --color-muted: var(--muted);
  --color-muted-foreground: var(--muted-foreground);
  --color-accent: var(--accent);
  --color-accent-foreground: var(--accent-foreground);
  --color-success: var(--success);
  --color-success-foreground: var(--success-foreground);
  --color-success-text: var(--success-text);
  --color-success-subtle: var(--success-subtle);
  --color-success-border: var(--success-border);
  --color-warning: var(--warning);
  --color-warning-foreground: var(--warning-foreground);
  --color-warning-text: var(--warning-text);
  --color-warning-subtle: var(--warning-subtle);
  --color-warning-border: var(--warning-border);
  --color-info: var(--info);
  --color-info-foreground: var(--info-foreground);
  --color-info-text: var(--info-text);
  --color-info-subtle: var(--info-subtle);
  --color-info-border: var(--info-border);
  --color-destructive: var(--destructive);
  --color-destructive-hover: var(--destructive-hover);
  --color-destructive-active: var(--destructive-active);
  --color-destructive-foreground: var(--destructive-foreground);
  --color-destructive-text: var(--destructive-text);
  --color-destructive-subtle: var(--destructive-subtle);
  --color-destructive-border: var(--destructive-border);
  --color-border: var(--border);
  --color-border-strong: var(--border-strong);
  --color-input: var(--input);
  --color-ring: var(--ring);
  --color-brand-tomato: var(--brand-tomato);
  --color-brand-tomato-foreground: var(--brand-tomato-foreground);
  --color-up: var(--up);
  --color-down: var(--down);
  --color-flat: var(--flat);
  --color-coin-gold: var(--coin-gold);
  --color-coin-silver: var(--coin-silver);
  --color-coin-copper: var(--coin-copper);
  --color-chart-grid: var(--chart-grid);
  --color-chart-1: var(--chart-1);
  --color-chart-2: var(--chart-2);
  --color-chart-3: var(--chart-3);
  --color-chart-4: var(--chart-4);
  --color-chart-5: var(--chart-5);
  --color-chart-baseline: var(--chart-baseline);
  --color-region-us: var(--region-us);
  --color-region-eu: var(--region-eu);
  --color-region-kr: var(--region-kr);
  --color-region-tw: var(--region-tw);
  --color-sidebar: var(--sidebar);
  --color-sidebar-foreground: var(--sidebar-foreground);
  --color-sidebar-primary: var(--sidebar-primary);
  --color-sidebar-primary-foreground: var(--sidebar-primary-foreground);
  --color-sidebar-accent: var(--sidebar-accent);
  --color-sidebar-accent-foreground: var(--sidebar-accent-foreground);
  --color-sidebar-border: var(--sidebar-border);
  --color-sidebar-ring: var(--sidebar-ring);
  --shadow-pop: var(--shadow-pop);
  --radius-sm: calc(var(--radius) - 4px);
  --radius-md: calc(var(--radius) - 2px);
  --radius-lg: var(--radius);
  --radius-xl: calc(var(--radius) + 4px);
  --ease-out: cubic-bezier(0.2, 0, 0, 1);
}

@layer base {
  * { @apply border-border outline-ring/50; }
  html { color-scheme: light; }
  html.dark { color-scheme: dark; }
  html, body, #app { min-height: 100%; }
  body {
    margin: 0; background: var(--background); color: var(--foreground);
    font-family: var(--font-sans); font-size: 0.875rem; line-height: 1.45;
    font-synthesis-style: none;   /* only 400 has a real italic: never fake an oblique */
    -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale;
  }
  ::selection { background: color-mix(in oklch, var(--brand-tomato) 25%, transparent); }
  :focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
  a { color: inherit; text-decoration-color: var(--border-strong); text-underline-offset: 3px; }
  a:hover { text-decoration-color: currentColor; }
  /* slashed-zero is a no-op on Google Fonts (zero is stripped); kept for a future self-host */
  .num, td, th, data { font-variant-numeric: tabular-nums slashed-zero; }
  kbd { font-family: var(--font-mono); }
}

@layer components {
  /* Newsreader is served at weight 600 only: never let the browser fake 700 */
  .text-display { font-family: var(--font-display); font-weight: 600; font-synthesis: none;
    font-size: 2rem; line-height: 2.25rem; letter-spacing: -0.01em; }
  .text-title { font-family: var(--font-display); font-weight: 600; font-synthesis: none;
    font-size: 1.5rem; line-height: 1.875rem; }
  .text-label { font-size: 0.75rem; line-height: 1rem; font-weight: 600;
    text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted-foreground); }
  .text-micro { font-size: 0.6875rem; line-height: 0.875rem; font-weight: 500; }
  .ledger-rule { border-bottom: 3px double var(--border-strong); }
  .money-grid { display: inline-grid; grid-template-columns: auto 3.2ch 3.2ch; justify-items: end; }
  .hatch { background: repeating-linear-gradient(45deg, var(--card) 0 4px, var(--border-strong) 4px 5px); }
  .page-wrap { width: 100%; max-width: 1440px; margin-inline: auto; padding-inline: 1rem; }
  @media (min-width: 64rem) { .page-wrap { padding-inline: 1.5rem; } }
  /* ▲ ▼ ≈ are not in the served latin subset: a fixed box stops fallback widths jittering a column */
  .dir-glyph { display: inline-block; width: 1ch; text-align: center; }
  /* coin and direction tokens fail contrast on --div-* fills: text takes binInk; letters, glyphs and signs stay */
  .heat-cell { --coin-gold: currentColor; --coin-silver: currentColor; --coin-copper: currentColor;
    --up: currentColor; --down: currentColor; --flat: currentColor;
    border: 1px solid transparent; }  /* shows as CanvasText in forced colors */

  .icon {
    --icon-fill: 0;
    --icon-opsz: 20;
    font-family: 'Material Symbols Outlined';
    font-style: normal;
    /* font-weight inherits on purpose: the @font-face declares a wght range, so it drives the wght axis */
    font-size: 1rem; line-height: 1; letter-spacing: normal; text-transform: none;
    white-space: nowrap; word-wrap: normal; direction: ltr;
    display: inline-block; width: 1em; height: 1em; flex-shrink: 0;
    overflow: hidden;               /* clips the ligature word before load or on font failure */
    vertical-align: middle;
    user-select: none; pointer-events: none;
    font-feature-settings: 'liga';
    -webkit-font-smoothing: antialiased;
    font-variation-settings: 'FILL' var(--icon-fill), 'GRAD' var(--icon-grad), 'opsz' var(--icon-opsz);
    transition: font-variation-settings 120ms var(--ease-out);
  }
  .icon[data-fill],
  :is([aria-current='page'], [aria-selected='true'], [aria-pressed='true'],
      [data-state='on'], [data-state='active'], [data-state='checked']) > .icon { --icon-fill: 1; }
}

/* utilities layer, so they beat .icon and take variants (md:icon-20). opsz floor is 20 */
@utility icon-16 { font-size: 1rem;    --icon-opsz: 20; }
@utility icon-20 { font-size: 1.25rem; --icon-opsz: 20; }
@utility icon-24 { font-size: 1.5rem;  --icon-opsz: 24; }
@utility icon-40 { font-size: 2.5rem;  --icon-opsz: 40; }
@utility icon-48 { font-size: 3rem;    --icon-opsz: 48; }

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important; animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important; scroll-behavior: auto !important;
  }
}
```

Contrast, computed from these exact values: oklch converted to sRGB, gamut-clipped and rounded to the 8-bit colour the browser paints, then WCAG 2.x relative luminance. Nothing is out of gamut. Text needs ≥4.5:1 on every surface it can sit on, including the `--muted` and `--accent` washes. Control edges, the focus ring and box borders need ≥3:1.

| Text (≥4.5) | Light (bg / card / muted / accent) | Dark (bg / card / muted / accent) |
|---|---|---|
| `--foreground` | 12.3 / 13.9 / 11.0 / 11.4 | 14.4 / 13.1 / 11.1 / 10.7 |
| `--muted-foreground` | 5.3 / 6.0 / 4.8 / 5.0 | 7.7 / 7.0 / 5.9 / 5.7 |
| `--up` | 5.2 / 5.9 / 4.7 / 4.9 | 7.7 / 7.0 / 5.9 / 5.7 |
| `--down` | 5.1 / 5.8 / 4.6 / 4.8 | 8.6 / 7.8 / 6.6 / 6.4 |
| `--primary` as link text | 8.0 / 9.0 / 7.1 / 7.4 | 10.1 / 9.2 / 7.8 / 7.5 |
| `--success-text` | 5.9 / 6.7 / 5.3 / 5.5 | 10.5 / 9.5 / 8.1 / 7.8 |
| `--warning-text` | 6.0 / 6.8 / 5.4 / 5.6 | 11.5 / 10.4 / 8.8 / 8.5 |
| `--info-text` | 6.1 / 6.9 / 5.5 / 5.7 | 9.8 / 8.9 / 7.6 / 7.3 |
| `--destructive-text` | 6.5 / 7.3 / 5.8 / 6.0 | 7.4 / 6.7 / 5.7 / 5.5 |
| `--coin-*` (lowest of the three) | 5.6 / 6.4 / 5.0 / 5.3 | 7.1 / 6.4 / 5.4 / 5.2 |

| Text on fills (≥4.5) | Light | Dark |
|---|---|---|
| `--primary-foreground` on primary / hover / active | 9.0 / 10.9 / 12.4 | 10.1 / 11.8 / 8.8 |
| `--secondary-foreground` on secondary / hover / active | 11.0 / 10.0 / 9.0 | 11.1 / 9.6 / 8.5 |
| `--destructive-foreground` on destructive / hover / active | 7.3 / 9.0 / 10.4 | 6.6 / 8.0 / 5.4 |
| success / warning / info `-foreground` on its fill | 6.1 / 6.0 / 6.9 | 9.9 / 10.7 / 9.8 |
| success / warning / info / destructive `-text` on its `-subtle` | 6.0 / 6.2 / 6.0 / 6.6 | 8.7 / 9.5 / 8.2 / 6.3 |
| `--foreground` on any `-subtle` (lowest) | 12.1 | 12.0 |
| `--brand-tomato-foreground` on `--brand-tomato` (pop button, pop badge) | 5.2 | 5.2 |

| Edges (≥3) | Light | Dark |
|---|---|---|
| `--ring` on bg / card / muted / accent | 4.5 / 5.1 / 4.0 / 4.2 | 13.2 / 12.0 / 10.1 / 9.7 |
| `--input` on bg / card / muted | 3.4 / 3.9 / 3.0 | 4.0 / 3.6 / 3.1 |
| status `-border` on its subtle / card / bg (lowest of the four) | 3.3 / 3.6 / 3.2 | 3.2 / 3.5 / 3.9 |
| primary and destructive fills on bg / card | 8.0 / 9.0 · 6.5 / 7.3 | 10.1 / 9.2 · 6.6 / 6.0 |
| `--chart-4` bars on bg / card | 3.0 / 3.4 | 3.3 / 3.0 |
| `--chart-3` line on bg / card | 6.6 / 7.5 | 3.7 / 3.3 |
| `--region-us` / `-eu` / `-kr` / `-tw` lines on bg / card (also end-label text, so ≥4.5) | 8.0 / 9.0 · 4.7 / 5.3 · 6.6 / 7.5 · 4.8 / 5.4 | 10.5 / 9.5 · 9.1 / 8.3 · 7.4 / 6.7 · 9.1 / 8.3 |
| `--up` / `--down` mover bars on card | 5.9 / 5.8 | 7.0 / 7.8 |
| `--brand-tomato` marks on bg / card | 2.9 / 3.3 (card only) | 4.9 / 4.5 |
| `--input` heatmap dot outline on card | 3.9 | 3.6 |

The thinnest margins are `--input` on `--muted` (3.04 light, 3.06 dark), the light and dark warning borders on their subtle boxes (3.28, 3.21), `--down` and `--up` on light `--muted` (4.60, 4.68), and `--region-eu` as end-label text on the light background (4.70). Re-run the test after any change to those. `--border-strong` (2.2:1) is decorative only: rules and the chart baseline, never a control edge. Raw `--brand-tomato` never carries text. As a mark it sits only on `--card` in light mode (3.3:1); as a fill it always pairs with `--brand-tomato-foreground`.

WP0 adds `src/lib/contrast.test.ts`. It reads `src/styles.css` with `node:fs`, collects the custom properties in `:root` and `.dark`, resolves `var()`, converts oklch and hex to 8-bit sRGB as above, and asserts every pair in these three tables. Because it parses the stylesheet, no token value is copied by hand, so any token change re-runs every pair. It also asserts ΔE×100 between `--up` and `--destructive` stays ≥ 7 (now 9.7 light, 10.0 dark) and between `--up` and `--brand-tomato` stays ≥ 15 (18.5, 15.9) in both themes, so the muted rust can't drift back into either red. The numbers above came from a throwaway node script using the same conversion; the test is the lasting check.

### Typography

Hybrid. Display headings (page H1, item name, section H2s and the wordmark) use Newsreader, a bracketed serif from Production Type with a ledger-book feel that sits well with oatmilk, forest and tomato. Everything else, every number included, uses Atkinson Hyperlegible Next, and Atkinson Hyperlegible Mono sets axis ticks, item IDs and `kbd`. The Braille Institute drew Atkinson so that easily confused characters look different. The default `0` is slashed, `I` has serifs, `l` has a tail and `1` has a flag and foot, which is what stops `10,010g` reading as `1O,O1Og` in a 13px table. Next's tabular digits are exactly as wide as Mono's (632 units), so prices, ticks and IDs share one digit grid. Newsreader never sets a number that has to line up: `price-hero` stays in Next.

Newsreader is requested as a single static instance, `opsz` pinned at 36 and weight 600. Sizes measured on 2026-11-22 by fetching each css2 URL with a Chrome user agent and summing the latin woff2 files:

| Newsreader request | Latin woff2 |
|---|---|
| `opsz,wght@6..72,500..700` (both axes) | 131.8 KB |
| `opsz,wght@6..72,600` (opsz axis kept) | 61.4 KB |
| `wght@500..700` (weight axis) | 58.2 KB |
| `wght@600` (default opsz) | 23.9 KB |
| `opsz,wght@36,600` (chosen) | 24.1 KB |

Dropping the `opsz` axis saves about 37 KB. Pinning it at 36 costs 0.2 KB over the default instance and gives the cut drawn for 24 to 36px, which is exactly the display and title sizes. Only 600 is loaded, so the display classes set `font-synthesis: none` and nobody may ask Newsreader for 700.

Load URL (latin woff2 is about 90 KB: Next 48 KB, Mono 18 KB, Newsreader 24 KB):

```
https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible+Mono:wght@400..500&family=Atkinson+Hyperlegible+Next:ital,wght@0,400..700;1,400&family=Newsreader:opsz,wght@36,600&display=swap
```

What the served Atkinson files contain, checked on 2026-11-22 by fetching this URL with a Chrome user agent and Brotli-decoding the latin woff2 subsets:
- Next keeps `pnum tnum` in GSUB, so `tabular-nums` works. Mono is monospaced and needs no `tnum`.
- Google strips `zero` and every `ssXX` feature, so `slashed-zero` does nothing here. The slashed zero comes from the default glyph.
- Neither cut has `smcp`, so `.text-label` uses real uppercase instead of browser-faked small caps.
- The latin subset has `−` (U+2212) but not `▲ ▼ ≈ ⌘`. Those fall back to a system font. `<Delta>` puts its glyph in a fixed `.dir-glyph` box so a column of deltas doesn't jitter, and `⌘` only appears in the search `kbd` hint.
- There is no CJK in any of the three. kr/tw item names fall back to system fonts, in headings too, which is why the display stack ends in `ui-serif, Georgia, serif`.

| Role | Size/LH | Face | Use |
|---|---|---|---|
| display | 32/36, -0.01em | Newsreader 600 (`.text-display`) | page H1, item name, wordmark (at 20/24). Never used for numbers |
| title | 24/30 | Newsreader 600 (`.text-title`) | section H2s, including "Statistics" |
| price-hero | 28/32 | Next 600 tnum | item market value |
| heading | 16/22 | Next 600 | card titles, statistics card H3s |
| body | 14/20 | Next 400 | default. Italic 400 only in About prose |
| table | 13/18 | Next 400, numbers 500 | cells, mover bar labels |
| label | 12/16 uppercase, +0.05em | Next 600 | column heads, axis titles (`.text-label`) |
| micro | 11/14 | Next 500 | timestamps, credit, heatmap weekday and hour labels (`.text-micro`) |
| mono | 11/14 | Mono 400 | axis ticks, `#id`, `kbd` (`font-mono`) |

Numbers are right-aligned and never italic. Percentages use one decimal and a real minus sign (U+2212). Nothing is larger than 32px.

**Locale [R].** The words report formatted in the viewer's locale. That is rejected because server and client render different strings and hydration breaks. Everything is fixed instead: numbers use `Intl.NumberFormat('en-US')`, and dates use UTC in `en-GB` style: `22 Nov 2026, 04:10 UTC`. Always wrap dates in `<time dateTime=ISO>`. No relative times.

### Icons

Material Symbols Outlined, as a variable font subset to the names we use. Rounded reads too soft for a dense ledger, and Sharp's mitred corners clash with the 6px radius. Outlined is calm line work, and the filled variant marks state only. `lucide-react` is removed (WP0).

`src/lib/icons.ts` is the single source. Adding an icon means adding one name here; the URL and the type follow.

```ts
// Must stay alphabetically sorted: Google Fonts icon_names contract (icons.test.ts enforces it).
export const ICON_NAMES = [
  'arrow_downward', 'arrow_upward', 'check', 'chevron_left', 'chevron_right', 'close',
  'dark_mode', 'error', 'expand_less', 'expand_more', 'info', 'light_mode', 'menu',
  'open_in_new', 'search', 'unfold_more', 'warning',
] as const
export type IconName = (typeof ICON_NAMES)[number]

export const ICON_FONT_HREF =
  'https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200' +
  `&icon_names=${ICON_NAMES.join(',')}&display=block`
```

Facts behind the URL, checked against the live API on 2026-11-22:
- The 17-name subset is 10 KB, against 4 MB for the full font.
- Narrower axis ranges give the same file size, so the full official ranges cost nothing. Axis tags go lowercase first (`opsz,wght`), then uppercase.
- The returned `@font-face` declares `font-weight` as the requested range, so CSS `font-weight` drives the `wght` axis. Icons take the weight of the text around them: 400 in body text, 500 in buttons.
- An unknown name still returns 200 with the glyph missing. The `IconName` union catches that at compile time.

`src/lib/icons.test.ts` asserts `ICON_NAMES` is sorted and has no duplicates, and that neither `package.json` nor any file under `src/` mentions `lucide-react`. The last check is there because `shadcn add` reinstalls lucide while `components.json` says `"iconLibrary": "lucide"`, and ESLint ignores `src/components/ui/**`. Leave `components.json` alone: every value it accepts is an SVG library.

`__root.tsx` `head.links`. Text fonts swap, icons block, so they need separate stylesheets:

```ts
links: [
  { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
  { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossOrigin: 'anonymous' },
  { rel: 'stylesheet', href: TEXT_FONTS_HREF }, // the Atkinson + Newsreader URL above, display=swap
  { rel: 'stylesheet', href: ICON_FONT_HREF },  // display=block: no flash of the "search" ligature word
  { rel: 'stylesheet', href: appCss },
]
```

There is no woff2 preload, because the gstatic URL is a versioned kit that only the CSS response knows.

The `.icon` class and `icon-*` sizes are in the stylesheet above. Never put Google's `.material-symbols-outlined` class on an element: Google ships it unlayered with `font-weight: normal; font-size: 24px`, which beats every Tailwind layer. shadcn's `[&_svg]` size and pointer selectors don't match a span, so `.icon` carries its own size, `flex-shrink: 0` and `pointer-events: none`. `opsz` is set per size instead of `font-optical-sizing: auto`, because Safari maps it differently.

`src/components/icon.tsx`:

```tsx
import type { ComponentProps } from 'react'
import type { IconName } from '#/lib/icons'
import { cn } from '#/lib/utils'

const SIZE = { 16: 'icon-16', 20: 'icon-20', 24: 'icon-24', 40: 'icon-40', 48: 'icon-48' } as const

type IconProps = { name: IconName; size?: keyof typeof SIZE; fill?: boolean } &
  Omit<ComponentProps<'span'>, 'children'>

export function Icon({ name, size = 16, fill, className, ...props }: IconProps) {
  return (
    <span
      aria-hidden="true"
      translate="no" // Google Translate would translate the ligature word and break the glyph
      data-fill={fill || undefined}
      className={cn('icon', SIZE[size], className)}
      {...props}
    >
      {name}
    </span>
  )
}
```

Rest props spread onto the span, so Radix `asChild` works (`SelectPrimitive.Icon asChild`). Sizes: 16 for inline text, menus, selects and table sort; 20 for header icon buttons; 40 for `StatePanel` art. 24 and 48 exist to match Material's sizes and nothing uses them yet.

| Name | Where |
|---|---|
| `search` | palette trigger, mobile search button, palette input |
| `menu` | mobile menu button |
| `close` | `dialog.tsx`, `sheet.tsx` |
| `dark_mode`, `light_mode` | theme toggle. Render both and swap with `dark:hidden` / `hidden dark:inline-block`, since the theme is only known on the client |
| `info` | info popover triggers, `StatePanel` |
| `warning` | stale banner, "Dropped from latest" banner |
| `error` | section error boundary, `StatePanel` |
| `arrow_upward`, `arrow_downward`, `unfold_more` | `DataTable` sort button: asc, desc, unsorted (muted). `aria-sort` stays on the `<th>` |
| `open_in_new` | Wowhead link |
| `chevron_left`, `chevron_right` | pager, dropdown sub-trigger |
| `expand_more`, `expand_less` | Select trigger and scroll buttons, realm button, "Show as table" disclosure |
| `check` | Select item, dropdown checkbox item |

Direction stays as the text glyphs ▲ ▼ ≈ inside `<Delta>`, not icons. The dropdown radio dot is a CSS dot.

**shadcn hand-edits (WP0, once).** No shadcn icon library is a font, and the import can't be swapped by wrapping, so this is the case where CLAUDE.md allows editing a generated file. Each edited file starts with `// edited: lucide → <Icon>, semantic tokens (DESIGN §4)` so whoever re-runs the CLI redoes it. In the five lucide files, replace the `lucide-react` import with `import { Icon } from '#/components/icon'`.

| File:line | From | To |
|---|---|---|
| `dialog.tsx:75` | `<XIcon />` | `<Icon name="close" />` (the sr-only "Close" stays) |
| `sheet.tsx:76` | `<XIcon className="size-4" />` | `<Icon name="close" />` |
| `select.tsx:44` | `<ChevronDownIcon className="size-4 opacity-50" />` | `<Icon name="expand_more" className="opacity-50" />` |
| `select.tsx:119` | `<CheckIcon className="size-4" />` | `<Icon name="check" />` |
| `select.tsx:153` | `<ChevronUpIcon className="size-4" />` | `<Icon name="expand_less" />` |
| `select.tsx:171` | `<ChevronDownIcon className="size-4" />` | `<Icon name="expand_more" />` |
| `dropdown-menu.tsx:102` | `<CheckIcon className="size-4" />` | `<Icon name="check" />` |
| `dropdown-menu.tsx:137` | `<CircleIcon className="size-2 fill-current" />` | `<span className="size-2 rounded-full bg-current" />` |
| `dropdown-menu.tsx:219` | `<ChevronRightIcon className="ml-auto size-4" />` | `<Icon name="chevron_right" className="ml-auto" />` |
| `button.tsx:11` default | `hover:bg-primary/90` | `hover:bg-primary-hover active:bg-primary-active` |
| `button.tsx:13` destructive | `text-white hover:bg-destructive/90 … dark:bg-destructive/60` | `text-destructive-foreground hover:bg-destructive-hover active:bg-destructive-active`, and drop `dark:bg-destructive/60` |
| `button.tsx:17` secondary | `hover:bg-secondary/80` | `border border-input hover:bg-secondary-hover active:bg-secondary-active` |
| `badge.tsx:15` destructive | `text-white … dark:bg-destructive/60 … [a&]:hover:bg-destructive/90` | `text-destructive-foreground … [a&]:hover:bg-destructive-hover`, and drop `dark:bg-destructive/60` |

Add `pop` variants: `button.tsx` `pop: 'bg-brand-tomato text-brand-tomato-foreground hover:bg-brand-tomato/90'` and `badge.tsx` `pop: 'bg-brand-tomato text-brand-tomato-foreground'`. Then `pnpm remove lucide-react`.

If the icon font fails to load, icons show a clipped piece of the ligature word. Every control still carries its own label, so nothing breaks. Find-in-page still matches ligature words such as "search".

### `<Money copper={number|null} variant="full"|"compact"|"axis" align?>` (`src/components/money.tsx`)

- Digits use `currentColor`. Only the `g`, `s`, `c` letters use the coin tokens, at 0.85em and weight 600, with no space before the letter.
- Silver and copper are zero-padded to 2 digits after a higher unit. Gold gets thousands separators.
- Variants:
  - `full`: every non-zero unit, e.g. `1,234g 05s 07c`.
  - `compact`: ≥1000g shows gold only (`12,346g`). ≥1g shows g and s. <1g shows s and c. Round half-up at the dropped unit.
  - `axis`: the largest unit only, ≤3 significant digits, with `k` from 10,000g up (`1.2kg`, `850g`, `40s`).
- `align` (table columns) renders `.money-grid` with 3 slots so the `g` letters line up. Empty slots keep their width.
- `null` renders `—` in muted text with sr-only text from the `reason` prop (default "No data"). `0` renders `0c`.
- Wrapper: `<data value={copper} aria-label="1234 gold 5 silver 7 copper">`. The letters and digits inside are `aria-hidden`.
- Pure formatters live in `src/lib/money.ts` and are unit-tested.

### `<Delta value={ratio|null} mode="change"|"vsHist"|"vsMedian" compact?>` (`src/components/delta.tsx`)

- `> +0.5%` shows `▲ +12.4%` in `--up`. `< −0.5%` shows `▼ −8.1%` in `--down`. Anything in between shows `≈ 0.0%` in `--flat`.
- The glyph is `aria-hidden` and sits in a `.dir-glyph` box. sr text is "up 12.4 percent" (mode change), "12.4 percent above 60-day average" (mode vsHist) or "12.4 percent above the cross-region median" / "…below…" / "about the same as other regions" (mode vsMedian).
- `compact` drops the glyph and the decimal: `+12`, `−3`, `0`, same colours and sr text. Only the day-by-day heatmap uses it, because 14 columns leave no room for the glyph. The sign still carries direction without colour.
- `null` shows `—` with the sr text "Not enough history yet". Never fake a 0%.

---

## 5. Chart and heatmap specs

Line and bar charts use TanStack Charts (`@tanstack/charts`), rendered on the server. Heatmaps, the mover bars and the market map are plain SVG or HTML so they render on the server. Shared rules:
- `isAnimationActive={false}` and `accessibilityLayer` on.
- One y-axis per chart. The single exception is statistics card 1, which pairs a money axis with a quantity axis (rules below). Horizontal grid lines in `--chart-grid`, a 1px baseline in `--chart-baseline`, no vertical grid.
- Y ticks: 4–5, using `<Money variant="axis">` in `.text-micro` with `--muted-foreground`. Price y-axes don't start at 0 (5% padding). Bar y-axes start at 0.
- X ticks: UTC `22 Nov`, labelled weekly beyond 21 days.
- Tooltip: `--popover` background, `--shadow-pop`, radius-md. Header is the date `Sat 22 Nov 2026`. Each row is swatch + label + `<Money full>` (or a unit count for sold/day), and the text uses text tokens.
- Every chart sits in `<ChartFigure>`. It provides `<figure>`, a `<figcaption>` holding a generated summary plus freshness and credit, the `ClientOnly` same-size skeleton (skipped with `clientOnly={false}` for the SVG heatmaps), and a "Show as table" disclosure (a `<button>` with `aria-expanded` and `aria-controls` pointing at the table's id) that renders the rows in a real `<table>`, newest first. Hidden, the table is not in the DOM, so it adds no tab stops.

### Item statistics (`StatsGrid`, item detail)

A 2×2 grid of cards under the H2 "Statistics", modelled on NexusHub's item page. Below `lg` it is one column. Each card is a bordered card with an H3 title, a range `Select` in its header (7D / 30D / 90D, accessible name "Range for {card title}", 44px touch target) bound to its own search key (`mvRange`, `cmpRange`, `heatRange`, `salesRange`) with `replace: true`, and a `ChartFigure` body. All four read the one 90-day `ItemHistory` payload, so a range change re-renders and never refetches. Range filtering, weekday bucketing, medians and summary sentences live in `src/components/item/stats.ts` as pure functions with unit tests.

When a range asks for more days than we have **[R]**, the select stays enabled, the card shows everything we have, and the caption says "Showing all {n} days we have".

**Card 1, Market value and quantity.**
- Region (no realm): market value as a line (`--chart-1`, 2px solid) and the 60-day average (`--chart-2`, 1.5px dashed) on the left money axis, sold/day as bars (`--chart-4`, 60% of the slot width, behind the lines) on a right axis that starts at 0. The two measures differ in mark type (line and bar), each axis carries a `.text-label` title ("Market value", "Sold per day"), and the tooltip names both, so nobody needs colour to tell them apart.
- With a realm: realm market value (`--chart-3`, 2px) and realm lowest buyout (`--chart-1`, 1.5px, dash `2 3`) share the one money axis, so there is no second axis. TSM publishes no realm sales, so the bars disappear and the caption says "Sales are only published per region."
- A dot marks the last point. On the region market value line that dot is `--brand-tomato` (the screen's one highlighted mark, with a 1px `--card` ring); every other end dot uses its line colour. Each line has a direct end label.
- Sparse history: 1 point shows the dated value card (§8) instead of a chart. 2–6 points put a dot on every point and use the actual days as the x domain.
- Summary text: "Market value {rose|fell} {x}% over {n} days, from {a} to {b}. Low {min} on {date}. Sold about {spd} a day on average."
- Table: day, market value, 60-day average, sold/day (or realm market value, lowest buyout).

**Card 2, Other regions.**
- Region: one line per region with data for the item, all four on one money axis. The colour is fixed per region (`--region-us/-eu/-kr/-tw`), and so is the dash (US solid, EU `6 3`, KR `2 3`, TW `8 3 2 3`), so a region looks the same on every item. The current region draws at 2.5px with an end dot, the others at 1.5px. Every line has a direct end label with the region code, and the inline legend lists them in fixed order with "(this region)" after the current one.
- With a realm: the card title becomes "This realm vs region" and draws two lines, realm market value (`--chart-3`) and region market value (`--chart-1`, dashed), from `realm.daily` and `points`.
- Needs at least 2 regions with at least 2 points each in range (or 2 realm days with a realm), otherwise it shows the §8 empty state for this card.
- Summary text: "In the last {n} days {REGION} averaged {pct} {above|below} the median of {k} regions." or, with a realm, "{Realm} averaged {pct} {above|below} the {REGION} market value."
- Table: day, then one column per region (or realm, region).

**Cards 3 and 4, heatmaps (`DotHeatmap`).** One component, two cards. Plain SVG inside `ChartFigure`, so the server renders it.
- Daily layout (the default): 7 rows, Mon to Sun (`.text-micro` labels on the left), one column per ISO week in range (labelled with the Monday as `22 Nov` above), cells 24×24px. Each day with a value draws one dot.
- The reference is the median of the values in range. The dot's colour is the shared diverging bin of `value / median − 1` (`binOf()` and `--div-*` from `src/lib/bins.ts`), and its area grows with the value: radius = `clamp(3, 7 × sqrt(value / median), 11)` px. Size carries magnitude without colour. Every dot gets a 1px `--input` outline, because the `--div-0` fill nearly matches the card.
- A day with no snapshot draws nothing. A day inside the range but after today is not drawn either, so the last column can be short.
- Card 3, "Heatmap: market value", uses region `mv`. With a realm, and once `realm.scans` covers at least 7 distinct days in range, it switches to the hourly layout NexusHub uses: 7 weekday rows by one column per UTC scan hour seen in range (TSM's few-hourly cadence gives columns like 02, 05, 08 … 23), each cell the mean realm market value for that weekday and hour. The caption says which layout is showing and that hours are UTC. With fewer than 7 realm days it stays on the daily region layout and says so.
- Card 4, "Heatmap: sales", uses region `spd` in the daily layout only. With a realm it stays region-wide and the caption says "Sales are only published per region." The legend reads "Fewer sales than usual ← → More sales than usual".
- Both need at least 7 daily points in range (for the hourly layout, 7 realm days). Below that the card shows the §8 empty state rather than a sparse grid that would suggest a pattern. Card 4 with every value 0 shows "No recorded sales in this range."
- `role="img"` on the SVG with a summary: "Highest on {weekday}s, on average {pct} above the {range} median. Lowest on {weekday}s, {pct} below." The hourly layout names the slot instead: "Highest on {weekday}s at {HH}:00 UTC, {pct} above the median. Lowest on {weekday}s at {HH}:00 UTC, {pct} below." The caption also states the size rule ("Bigger dots mean higher values"), since a legend of colours alone doesn't explain it. The table toggle lists day (or weekday and hour), value and difference from the median as `<Delta mode="vsMedian">`. A `DivergingLegend` (labels "Below the range median" / "Above the range median" for card 3) sits before the SVG.

### Biggest increase and decrease (`MoverBars`, Market page)

Replaces the old Movers lists. Two charts side by side from `lg` up and stacked below: "Biggest increase" (`dir: 1`) and "Biggest decrease" (`dir: −1`), top 10 each. They are HTML, not a chart library: each chart is a `<table>` with a `<caption>`, one row per item, so item names stay real links and the Wowhead icon script can decorate them.
- Columns: item (`<th scope="row">`, an `ItemLink`, left-aligned, 2-line clamp, never angled), the bar (a decorative `<span aria-hidden>` whose width is `|change| / max |change|` of its own chart, minimum 2px), and the value as `<Delta mode="change">` in a right-aligned column.
- Horizontal bars, because item names are long and horizontal labels read without tilting your head. Increase bars grow right from a shared zero line in `--up`. Decrease bars grow left from the zero line on the right edge in `--down`, so the two charts read as one diverging pair. Direction is also in the `▲`/`▼` glyph, the sign and the sr text, so the colour is never alone.
- Controls above both: **Measure** `ToggleGroup` "Price" / "Popularity" (bound to `by`) and **Window** `ToggleGroup` "vs 60-day avg" / "Since yesterday" / "7 days" (bound to `movers`). With Popularity, "vs 60-day avg" is disabled with the inline reason "TSM has no 60-day sales average". A disabled window keeps the §8 copy.
- Popularity shows the change in sold/day. A secondary line under each value gives `{from} → {to} a day` in `.text-micro`.
- Fewer than 10 qualifying items shows the rows there are, captioned "Only {k} items moved more than 0.5%". Zero rows shows the §8 empty state for the chart.

### Item icons and tooltips (Wowhead)

Wowhead's official tooltip script adds item icons and hover tooltips as progressive enhancement. The layout never depends on it.
- `src/components/wowhead-tooltips.tsx` (WP0) is mounted once in `__root.tsx`. After hydration (a `useEffect`, never during SSR) it sets `window.whTooltips = { colorLinks: false, iconizeLinks: true, renameLinks: false, iconSize: 'small' }` and appends `<script src="https://wow.zamimg.com/js/tooltips.js" async>`. It loads once per page, never on `/` or `/about`, and a failed load is ignored.
- `ItemLink` (internal link to `/$region/items/$id`) carries `data-wowhead="item={id}&domain=forever"`, and `WowheadLink` is `<a href="https://www.wowhead.com/forever/item={id}" data-wowhead="item={id}&domain=forever">`. The `domain` parameter picks the game version (wowhead.com/tooltips, read 2026-11-22), so icons appear in tables, the mover bars, palette results and the item header. A single link can override the size with `data-wh-icon-size`.
- The script inserts its icon as the first child of the `<a>`. React must never own that position, so `ItemLink` renders `<a …><span>{name}</span></a>` and only ever updates the inner span. The icon's span is never in the SSR HTML, so there is no hydration mismatch.
- After each client navigation (router `onResolved`), the component calls `window.WH?.Tooltips?.refreshLinks?.()` so new rows get icons. That function is not on the documented page, so every part of the call is guarded.
- No space is reserved for the icon. Without the script, a link is just its name. `renameLinks: false` keeps our TSM names, and `colorLinks: false` keeps our link colour and contrast. Wowhead is never scraped or fetched server-side (it answers bots with 403).
- The tooltip is hover-only, so it is decoration. Everything it shows that matters (name, price) is already on the page.

### Market map (`MarketMap`, Market page)

- A squarified treemap of the top 100 items by gold volume, laid out by `src/components/market/treemap.ts` and rendered as absolutely positioned HTML link tiles (percent coordinates), so it is plain HTML in the SSR output. Tile area is gold/day.
- Tile colour is a diverging bin of `vs_hist` by default. When `by=price`, `movers=d1` and d1 is available, the map follows the same metric. Popularity never colours the map. **[R]** No `coalesce` mixing of metrics.
- Bins: |x| < 2% `--div-0`, then ±2/5/15/35% for steps 1–4, open-ended at 4. Null uses `.hatch`.
- Tile label: the name, plus a signed % when the tile is ≥ 64×32px, 12px weight 600. Label ink by bin:
  - light mode: 0 and ±1–2 use `--foreground`, ±3–4 use `--card` (lowest pair 4.9:1, `--card` on `--div-n3`)
  - dark mode: 0 and ±1–2 use `--foreground`, ±3–4 use `--background` (lowest pair 6.7:1, `--foreground` on `--div-n2`)
  - null (`.hatch`): `--foreground`
  - `src/lib/bins.ts` exports `binInk(bin, theme)` with exactly this mapping, and a unit test covers all 9 bins in both themes
- Legend below: `<DivergingLegend labels={['Cheaper than usual', 'Pricier than usual']} />` (`src/components/diverging-legend.tsx`, WP0). It renders the 9 bin swatches as a list, not an image: each `<li>` holds the swatch (`aria-hidden`, with the `--input` outline so `--div-0` stays visible) and its range as text (`−35% or less`, `−15 to −35%`, …, `±2%`, …, `+35% or more`), plus a hatch swatch labelled "No data". Every heatmap shares it, so a colour is always decodable without perceiving hue.
- Click opens item detail.
- Accessibility **[R]**: the tile container is `role="img"` with an aria-label summary ("Top 100 items by gold traded per day. 34 above usual, 41 below."). Tiles are not tab stops. A "List view" toggle placed **before** the map in DOM order renders the same 100 rows in `DataTable`, and that table is the keyboard and screen-reader path. This replaces the APG grid proposal, which costs too much for a treemap.

### Heatmaps page (`/$region/heatmap`)

Three heatmaps, all plain HTML with no chart library. They reuse `--div-*`, `binOf()` and `binInk()` from `src/lib/bins.ts` with the market map's bins, so there are no new tokens. Cells keep a 2px surface gap (`border-spacing: 2px` on tables, `gap: 2px` on the grid), and every coloured cell is a `.heat-cell`. Each cell prints its value, so there is no hover tooltip and no "Show as table": the heatmap is the table, and colour is added on top. Rows get `--accent` on hover and `:focus-within` to help track a row. Each heatmap has a `DivergingLegend` before it in DOM order.

**Across regions.** A `DataTable` (cells go full-bleed through `columnDef.meta.cellClassName`). Columns: Item (`<th scope="row">` with `ItemLink`), US, EU, KR, TW, Spread. Regions stay in fixed order, and the current region's header gets a 3px `--brand-tomato` underline and sr text "(this region)".
- Cell background is `--div-{bin of index}` with `binInk` text. `metric=index` shows `<Delta mode="vsMedian">`. `metric=price` shows `<Money compact>`, and the colour still comes from the index.
- A null cell is `.hatch` with `—` and sr text "Not listed in {REGION}".
- Spread is plain text with one decimal and no colour, with an info popover.
- Minimum cell 72×32. On mobile the Item column is sticky and the table scrolls sideways (the `DataTable` rule).
- Sort header buttons set `sort`. `sortHeatRows` in `src/lib/heatmap.ts` applies it in render, so the SSR HTML is already sorted and a sort or metric change sends no request.

**Against the 60-day average.** A `<figure>` holding an `<ol>` laid out as `grid-template-columns: repeat(auto-fill, minmax(140px, 1fr))`. Tiles are all the same size. Each `<li><a>` holds the name (2-line clamp) and `<Delta mode="vsHist">`, on the bin of `vsHist` with `binInk` text. Sorted by `vsHist` descending, so the grid runs from pricier to cheaper. A null `vsHist` goes last as a hatch tile. The figcaption is a summary: "25 items: 14 pricier than usual, 9 cheaper, 2 about usual."

**Day by day.** A `<table>` with items as rows and up to 14 `<th scope="col"><time>22 Nov</time></th>` columns. Cells are 44×28, coloured by the bin of `d1`, showing `<Delta mode="change" compact>`. This is the one documented exception to "glyph always" (see `Delta`).

Grid widgets are rejected for all three. The cells are read-only and already print their values, and APG grid exists to move focus between interactive cells. A grid would also push screen readers into focus mode, which turns off their table commands. The only tab stops are the controls, the sort buttons and the item links.

---

## 6. Page layouts and content priority

**Global chrome (foundation)**
- Skip link, then a sticky 56px header:
  - wordmark: "Credit Sylvanas", Newsreader 600 at 20/24 in `--primary`, with a 3px `--brand-tomato` underline under "Sylvanas"
  - nav: Market, Items, Heatmaps, Realms, with `aria-current`
  - command palette trigger (centre, max 480px, shows `formatForDisplay('Mod+K')`: ⌘K on macOS, Ctrl+K elsewhere; see Command palette below)
  - region links US EU KR TW **[R]**: real `<a>` links styled as a segmented control, `aria-current` on the active one. Switching region keeps the subpath, `q`/`sort` and the four item ranges, drops `realm`/`faction`, and keeps `itemId`. Because `$region` retains `realm`/`faction` through `retainSearchParams`, the links must pass `search: (prev) => ({ ...prev, realm: undefined, faction: undefined })`. A key that is left out gets retained. `region-nav.test.tsx` asserts the built hrefs contain no `realm=`.
  - theme toggle
- Mobile: wordmark, search icon and a menu button opening a `Sheet` with the nav and region links.
- Context bar, 40px, under the header on `$region` routes: realm button, faction toggle (realm set only), and the freshness stamp on the right.
- Stale banner slot under the context bar.
- Footer on every page: credit link, not-affiliated note, About link.
- `/` and `/about` hide the region links, since there is no region yet. The palette trigger stays; its Region group and item search then default to US.

**Command palette (Mod+K)**

A port of the wepublish editor palette (reference copy in the session scratchpad, `wepublish-command-palette/`). Same behaviour, restyled with our tokens:
- `Mod+K` toggles it from anywhere through `useHotkey` from `@tanstack/react-hotkeys` (`COMMAND_PALETTE_HOTKEY = 'Mod+K'`). The handler skips events that are already `defaultPrevented`.
- The header trigger is a button with the search icon, the label "Search or jump to…", and a `kbd` showing `formatForDisplay(COMMAND_PALETTE_HOTKEY)`.
- The dialog is shadcn `Dialog` placed near the top of the viewport, not cmdk. Inside: a combobox `<input role="combobox" aria-expanded aria-controls aria-activedescendant>`, a `role="listbox"` grouped by section (each group a `role="group"` with a visible label), and a key-hints footer (↑↓ to move, Enter to open, Esc to close).
- Matching runs `searchCommands` (fuzzy title match, section-qualified title at 0.8, keywords at 0.5), then `groupMatches` assigns each match a flat index for keyboard movement. Matched characters render in `<mark>`. ArrowUp/ArrowDown wrap around, Home/End jump, Enter performs, hover selects. A visually hidden `role="status"` announces the result count. The entrance animation is opacity and transform only and drops under reduced motion.
- Groups, in order: **Navigate** (Market, Items, Heatmaps, About; Realms once `realms.ts` has entries), **Region** (switch to US, EU, KR or TW and keep the current page, with the same search rules as the region links), **Realm** (only once realms exist), **Theme** (Light, Dark, System), and **Items**.
- **Items** is live: once the query has 2 or more characters, `useQuery(searchItemsQuery({ region, q }))` with `q` debounced 200ms through `useDebouncedValue` from `@tanstack/react-pacer`, and `placeholderData: keepPreviousData` so the list doesn't flash. Up to 8 rows, each an `ItemLink` (so Wowhead adds the icon), `<Money compact>` and sold/day. Enter goes to item detail. The group shows "Searching…" while pending and "No items match" when empty; a failed search shows "Item search failed" inside the group only.
- Layout: max width 1440, gutters 16px below `lg` and 24px from `lg` up, 4px spacing base. Cards are border-only, 16px padding, radius 6px. Shadows only on popovers and dialogs. No gradients, glass or blur.

**`/`**
1. H1 "WoW Forever auction house prices" and one sub line.
2. 4 large region cards (`US`, plus "Americas & Oceania" and so on), each a link to `/$region`.
3. A one-line explanation of where the data comes from.
4. Footer.

**`/$region` Market**
1. H1 `{REGION} auction house` with the freshness line. With a realm set, add the note "Market overview is region-wide." **[R]** Market ignores realm context in v1.
2. Row 1 (lg: 7/5 columns):
   - **Hottest**, tabs `hot` = "Most gold traded" | "Most sold". Top 20 rows: rank, item (link), market value, vs 60-day avg `<Delta>`, sold/day, gold/day. A Change column appears only when d1 is available. The #1 rank is set in `--brand-tomato` weight 600 (the highlighted mark), other ranks in `--muted-foreground`. Apply the 1px `--border-strong` margin line between rank and item, and `.ledger-rule` on the header. "See all items" links to `/items?sort=soldPerDay`.
   - **Biggest moves** (§5 `MoverBars`): the Measure and Window toggles, then "Biggest increase" and "Biggest decrease", top 10 each, stacked in this 5-column slot. Unavailable windows are disabled with the reason inline.
3. Row 2, full width: **Market map** (deferred) with legend and List view toggle.
4. Below `md`, everything is one column. Hottest drops the gold/day and sold/day columns. The mover bars keep all three columns; the bar shrinks first.

**`/$region/items` Items**
1. H1 "Item prices" and the search input. Typing updates `q` after a 250ms debounce (`useDebouncedCallback` from `@tanstack/react-pacer`) with `replace: true`, and resets `page`.
2. A live result count.
3. `DataTable` columns: Item (link plus a Wowhead `open_in_new` icon), Market value, 60-day avg, vs avg, Avg sale, Sold/day, Sale rate. With a realm, add Realm market value and Lowest buyout after Market value. Sorting changes the URL and the data comes from the server. While loading, the old rows stay visible, dimmed, with `aria-busy`.
4. Pager: "Showing 1–50 of 4,812" with Prev/Next as `<Link>`s.
5. Mobile: Item, Market value and vs avg stay visible. The table scrolls sideways inside a labelled region.

**`/$region/items/$itemId` Item detail**
1. Item name as H1 (display), `#id` in `font-mono`, View on Wowhead with the `open_in_new` icon (the Wowhead script adds the item icon to that link once it loads), a "Volatile" badge when applicable.
2. Price block with `.ledger-rule`: market value (price-hero) plus a `<Delta vsHist>` (sr text such as "12% below usual"). Then 60-day avg, avg sale, sold/day, sale rate, each with an info popover from the glossary.
   The price block takes 8 columns from `lg`. Beside it (4 columns): the **Other regions** strip, 4 rows of region, `<Money compact>`, and index vs median as `<Delta>`. Region names link to the same item in that region.
3. H2 **Statistics** (§5 `StatsGrid`), streamed under `<Suspense>` with a skeleton of four cards at their final size: Market value and quantity, Other regions (or This realm vs region), Heatmap: market value, Heatmap: sales. 2×2 from `lg`, one column below.
4. Realm section, only when realms exist for the region: a table of realm, faction, ruleset badge, market value, lowest buyout ("No listings" when 0), recent. When a realm is selected, its row is highlighted and pinned first.
5. Freshness and credit.

**`/$region/heatmap` Heatmaps** (heatmap rendering rules in §5)
1. H1 "Price heatmaps" with the freshness line. With a realm set, add the note "Heatmaps are region-wide." Sales and cross-region data exist only per region.
2. One control row above everything: **Items** `ToggleGroup` 10 / 25 / 50 (bound to `n`) and **Show** `ToggleGroup` "% vs median" / "Price" (bound to `metric`). Both use `replace: true` and 44px touch targets.
3. H2 **Across regions**: intro, legend, table.
4. H2 **Against the 60-day average**: intro, legend, tile grid.
5. H2 **Day by day**: intro, legend, then the table under `<Suspense>` with a skeleton at its final size.
6. Freshness and credit.

**`/$region/realms`**
1. H1 "Realms" and the ruleset `ToggleGroup` (All, Normal, PvP, RP, RP-PvP).
2. A list: name, ruleset badge, and Alliance and Horde links to `/$region?realm=slug&faction=…`.
3. The empty state, which is what ships.

**`/about`**: `prose` at 16px. Sections: What the numbers mean (the glossary), Where the data comes from and how often it updates (TSM region prices once a day, realm prices every few hours. We keep every daily snapshot and show the last 90 days. The static text states no date; data pages and the Data log show the dates), Data log, Credit and not-affiliated note, and No API or downloads (one sentence on why).

The **Data log** (`src/components/about/data-log.tsx`) is a `<table>` with caption "Recent price imports": fetched (UTC `<time>`), TSM scan time, region (and realm), rows, status as a word with its status icon, reason, and the 12-character hash in `font-mono`. It loads after hydration through `useQuery(importLogQuery({ limit: 20 }))` inside `ClientOnly`, with a same-size skeleton, `aria-busy` while loading, its own empty state and its own "Section failed" boundary, so the prerendered page never depends on D1. No row links anywhere: no source URL, no R2 key, no file.

---

## 7. Copy deck

House rules:
- Sentence case. No em dashes in UI copy, except the lone missing-value glyph `—`.
- Use ICU plurals. Amounts are always `12g 34s 56c`.
- Dry humour only on empty or 404 pages, at most one line.
- Title suffix: ` · Credit Sylvanas`.

| Slot | Copy |
|---|---|
| Skip link | Skip to content |
| Nav | Market · Items · Heatmaps · Realms |
| Region names | US: Americas & Oceania · EU: Europe · KR: Korea · TW: Taiwan |
| Search label / placeholder | Search items / `Item name or ID, e.g. Arcanite Bar` |
| Search, no results | No item matches "{q}" in {REGION}. Then the link "Search all items" to `/items?q=` |
| Realm button | `All realms (region)` / `Realm: {name}` |
| Freshness | `Pricing data from TradeSkillMaster · Prices from TSM scan 22 Nov 2026, 04:10 UTC, imported 22 Nov 2026, 19:31 UTC`. "TradeSkillMaster" is a link to https://tradeskillmaster.com here too, so every price view carries the linked credit, not just the footer |
| Footer credit | Pricing data from [TradeSkillMaster](https://tradeskillmaster.com) |
| Not affiliated | Credit Sylvanas is a fan project. It is not affiliated with or endorsed by TradeSkillMaster or Blizzard Entertainment. World of Warcraft is a trademark of Blizzard Entertainment, Inc. |
| Wowhead link | View on Wowhead (sr: "opens Wowhead") |
| Region scope note | Region prices average every {REGION} realm. Prices on your realm may differ. |

| Page | `<title>` | H1 | Meta description |
|---|---|---|---|
| `/` | WoW Forever auction house prices | WoW Forever auction house prices | Daily World of Warcraft Forever auction house prices for US, EU, KR and TW, with price history. Pricing data from TradeSkillMaster. |
| Market | {REGION} Forever auction house prices | {REGION} auction house | Daily WoW Forever auction house prices for {REGION}: most traded items, biggest price moves and price history. Pricing data from TradeSkillMaster. |
| Items | Item prices · {REGION} Forever AH | Item prices | Search and sort every item on the {REGION} Forever auction house by market value, sale rate and daily sales. |
| Item | {Item} price · {REGION} Forever AH | {Item} | {Item} on the {REGION} Forever auction house: market value {mv}, sells about {spd} a day. Price history updated daily. |
| Heatmaps | Heatmaps · {REGION} Forever AH | Price heatmaps | See where the top {REGION} Forever auction house items are pricier or cheaper: across regions, against their 60-day average, and day by day. Pricing data from TradeSkillMaster. |
| Realms | Realms · {REGION} Forever AH | Realms | Pick a {REGION} Forever realm to see realm prices. |
| About | About and data sources | About this site | How Credit Sylvanas gets its prices, what each number means and how often it updates. |
| 404 | Page not found | Page not found | (noindex) |

Section intros on Market:
- Hottest: "Ranked by gold traded per day across {REGION}." (or "units sold per day")
- Biggest moves, Price: "Today's market value compared with the 60-day average." / "…since the previous daily update." / "…7 days ago."
- Biggest moves, Popularity: "Change in units sold per day since the previous daily update." / "…since 7 days ago."
- Biggest increase caption: "Top {k} {REGION} items by {price|popularity} increase, {window}." Biggest decrease caption: the same with "decrease".
- Market map: "Tile size is gold traded per day. Colour is today's price against the 60-day average."

Heatmaps page:

| Slot | Copy |
|---|---|
| Across regions intro | Top {n} items by gold traded per day in {REGION}. Each cell compares that region's market value with the middle value of every region that lists it. Regions have separate economies, so a gap means scarce or plentiful there, not an exchange rate. |
| Across regions caption | Top {n} {REGION} items, market value in each region against the cross-region median. Sorted by {gold traded per day \| spread \| name}. |
| Across regions legend | Cheaper than other regions ← → Pricier than other regions |
| 60-day intro | Today's market value against each item's own 60-day average in {REGION}. Pricier first. |
| 60-day legend | Cheaper than usual ← → Pricier than usual |
| Day by day intro | Market value change since the previous daily update, last 14 days. |
| Day by day legend | Fell ← → Rose |
| Sort announcement | Sorted by {gold traded per day \| spread \| name}, {highest \| A to Z} first. |

Item statistics:

| Slot | Copy |
|---|---|
| Section H2 | Statistics |
| Card titles | Market value and quantity · Other regions (with a realm: This realm vs region) · Heatmap: market value · Heatmap: sales |
| Range select | 7 days · 30 days · 90 days (visible text `7D` `30D` `90D`) |
| Range wider than history | Showing all {n} days we have. |
| Realm sales note | Sales are only published per region. |
| Heatmap caption, daily | Each dot is one day. Bigger and redder means further above the {range} median, bluer means below. |
| Heatmap caption, hourly | Each dot is the average for that weekday and hour (UTC) on {realm}, from {n} days of scans. |
| Heatmap legend, sales | Fewer sales than usual ← → More sales than usual |

**Glossary.** Each label has an info popover. The full sentence goes on About.

| Field | Label | Popover |
|---|---|---|
| marketValue | Market value | What this usually sells for right now, based on auction listings over the last couple of weeks. |
| historical | 60-day average | Market value averaged over about 60 days. Compare it with market value to spot spikes and dips. |
| avgSalePrice | Avg. sale price | What buyers actually paid on average when this item sold. |
| saleRate | Sale rate | Share of listings that sell. 25% means about 1 in 4 auctions finds a buyer. |
| soldPerDay | Sold per day | Average units sold per day across the region. (Verify the per-realm vs region-total wording against the TSM docs before launch, by a human, not by fetching their site.) |
| minBuyout | Lowest buyout | Cheapest buyout on this realm at the last scan. |
| recent | Latest scan value | Market value from the most recent scan only. Reacts fast but can be noisy. |
| gold/day | Gold per day | Sold per day times average sale price. |
| vs avg | vs 60-day avg | How today's market value compares with the 60-day average. +20% means 20% pricier than usual. |
| Change | Change | Market value change since the previous daily update. |
| popularity | Popularity | Change in units sold per day. Only items that sold at least one a day before the change count. |
| index | Cross-region index | How this region's market value compares with the middle value across US, EU, KR and TW. +20% means 20% pricier than the typical region. |
| spread | Spread | Gap between the cheapest and priciest region, as a share of the median. A high spread means the same item costs very different amounts by region. |

---

## 8. State inventory

| Where | State | Trigger | Copy / behaviour |
|---|---|---|---|
| Global | Stale | Region `updatedAt` > **60h** old **[R]**. With one ingest a day at 19:30, a file that TSM updates just after the run is fetched 24h later and then shown for another 24h, so normal data can be nearly 48h old. 60h fires only after a missed daily update | Banner, `role="status"`, warning icon: **Prices may be out of date.** Last update: {date}. We're showing the last good data until the next update arrives. |
| Global | Server error | A loader throws outside a deferred section (for example D1 unreachable or migrations not applied) | Router `defaultErrorComponent` (`src/components/error-page.tsx`), status 500, same header, footer and credit: **Something broke on our side.** Button **Try again** calls `router.invalidate()`. No stack trace in production; the error is logged with `console.error` so Workers observability keeps it |
| Global | No data at all | Migrated D1 with no `imported` row for any region | `<main>` empty state, status 503: **No prices yet.** This site hasn't finished its first daily price update. Prices appear here after it runs. Dev only: `Run pnpm db:seed to load local data.` |
| Global | Region has no data | `hasData=false` | Status 503, `Cache-Control: no-store`. **No {REGION} prices yet.** We haven't saved a price update for {REGION}. Last successful import: {fetchedAt of that region's newest `imported` row, or "none yet"}. Try another region in the meantime. Then links to the regions that have data. |
| About | Data log empty | `getImportLog` returns `[]` | Inside the Data log only: **No imports yet.** The first daily price update hasn't run. |
| About | Data log failed | the call rejects | The section's own "Section failed" boundary. The rest of About is static and unaffected. |
| Global | Invalid region | `/xx` | 404: **There's no "{xx}" region.** Forever auction houses exist in US, EU, KR and TW. Then the region links. |
| Global | Section failed | A loader or a streamed query rejects | Section error boundary: **These prices didn't load.** That's a problem on our side, not your connection. Button **Try again** calls `router.invalidate()` and moves focus to the section H2. |
| Global | 404 | Unknown path | **Page not found.** That page doesn't exist. Try searching for an item instead. Then the search trigger and "Go to {REGION} market". |
| Global | Loading | Deferred section | A static `--muted` skeleton in the final layout (no shimmer) with `aria-busy` and sr-only "Loading {section}…". After 10s: "Still loading. This is taking longer than usual." |
| Market | Day 1 | 1 snapshot | Hottest works with no Change column. Biggest moves with Price and "vs 60-day avg" works. The other two windows are disabled with "Available after the second daily update ({date})" / "Available from {d7From} ({n} of 7 days so far)." Popularity has no usable window yet, so both charts show: **Popularity changes start on {date}.** Sales need two daily updates to compare. The map uses vs_hist. |
| Market | No movers | a chart has 0 rows | In that chart only: **Nothing moved more than 0.5% {window}.** The other chart still renders. |
| Market | Realm set | `realm` present | Note: "Market overview is region-wide." |
| Items | Default | – | Live count: "{n, plural, one {# item} other {# items}}" or "{n} items matching "{q}"" |
| Items | No results | `q` matches nothing | **No items match "{q}" in {REGION}.** Check the spelling, try part of the name ("Arcanite" instead of "Arcanite Bar"), or search by item ID. Then "Most sold right now" with 5 links from `getHottest({by:'traded',limit:5})`. |
| Items | Numeric miss | all-digit `q` | **No item #{id} in {REGION}.** Then the link "Look it up on Wowhead". |
| Items | Page past end | `page > lastPage` | Same as no results, with "Back to page 1". |
| Item | 1 point | `points.length === 1` | Card 1 shows the value card: **Price history starts {date}.** We save one snapshot a day, so this chart fills in over time. Check back tomorrow for the first trend. Cards 2 to 4 show their own empty states below. |
| Item | 2–6 points | – | Card 1 and card 2 put a dot on every point. Caption: "{n} days of history (since {date})". |
| Item | Card 2, one region | fewer than 2 regions with 2+ points in range | **Only {REGION} has a price history for this item so far.** Other regions appear here once they list it on two daily updates. |
| Item | Card 2, realm too new | realm selected, fewer than 2 realm days | **{Realm} history starts {date}.** The comparison appears after the second day of realm scans. |
| Item | Heatmap too short | fewer than 7 daily points in range | **The heatmap needs a week of daily updates.** We have {n} of 7 for this item in {REGION}. The first full week ends {date}. With a short range selected and longer history available, add: "Pick 30D or 90D to see more." |
| Item | Hourly not yet | realm selected, fewer than 7 realm days | Card 3 shows the daily region layout with the caption: "Hourly view for {realm} starts after 7 days of scans ({n} so far)." |
| Item | No sales | card 4, every value 0 in range | **No recorded sales in this range.** TSM saw no {REGION} sales for this item in the last {range}. |
| Item | Wowhead script blocked | script fails or is blocked | Nothing visible: links show names without icons. No error message. |
| Item | Not in this region, in others | `current=null`, other regions have it | 404 noindex: **{Item} isn't on the {REGION} auction house.** It's listed in: {links}. Name and Wowhead link still shown. |
| Item | Unknown everywhere | No `items` row | 404: **We don't have prices for item #{id}.** It may not be tradable, or nobody has listed it yet. Then View on Wowhead · Search items. |
| Item | Dropped from latest | `lastSeenDay < cur` | Banner: **Not seen in {REGION} in the latest update ({date}).** Showing the last known prices from {lastDate}. The chart still renders. |
| Item | No recent sales | asp=0 and spd=0 | Avg sale and sold/day show "No recent sales". |
| Item | Realms empty | – | The realm section is absent. |
| Realm UI | `realms.ts` empty for region | ships this way | The realm button opens a popover: **Realm prices aren't available yet.** Forever realm names aren't published anywhere, so we haven't added any realms. Region prices below cover every {REGION} realm. No faction or ruleset controls are rendered. |
| Realms page | Empty | same | **No realms on the books yet.** TSM publishes no Forever realm list, so we add realms by hand. Region prices cover every realm in {REGION}. Then a link to the market. |
| Realms page | Ruleset filter matches 0 | – | No {ruleset} realms added for {REGION}. Button **Show all realm types**. |
| Heatmaps | Day 1 | 1 snapshot | Across regions and 60-day work fully. Day by day shows the "Daily not yet" panel. |
| Heatmaps | Daily not yet | `days < 7` | The H2 stays. `StatePanel`: **Daily changes start on {date(from)}.** We've saved {days} of 7 daily updates for {REGION}. Until then, the heatmaps above use TSM's 60-day average, which works from day one. |
| Heatmaps | One region only | `regionsWithData.length < 2` | Across regions shows: **Cross-region comparison needs two regions.** Only {REGION} has prices so far. The other two heatmaps still render. |
| Heatmaps | Region missing | a region has no data | Its column stays, every cell hatched with sr text "No {R} prices yet", and the header says "(no data yet)". |
| Heatmaps | Item missing in a region | cell null | `.hatch` and `—`, sr "Not listed in {R}". Spread is null and sorts last. |
| Heatmaps | Too little trading | `rows.length === 0` | **Not enough trading in {REGION} to build a heatmap.** Items need about one sale every two days to count. Then the link "Browse all items" to `/items`. |
| Heatmaps | Fewer rows than n | `rows.length < n` | Caption: "Top {rows.length} items (only {k} pass the trading filter)". |
| Heatmaps | Changing `n` | client nav | The old tables stay, dimmed, with `aria-busy`. |
| Heatmaps | Daily loading | deferred | The global Loading state, at n rows × 14 columns × 28px, sr "Loading daily changes…". |
| Heatmaps | Daily failed | the streamed `dailyChangeQuery` rejects | The global "Section failed" boundary. |
| Heatmaps | Realm set | `realm` present | Note: "Heatmaps are region-wide." |
| Realm URL | Unknown slug | `?realm=x` not configured | 404: **We don't track "{slug}" yet.** Then the link "See {REGION} region prices". |

---

## 9. Accessibility (WCAG 2.2 AA)

- Element order: skip link → `<header>` (`<nav aria-label="Main">`, `<nav aria-label="Region">`) → `<main id="main" tabIndex={-1}>` → `<footer>`. `<html lang="en">`.
- One H1 per page, H2 per section, no skipped levels. On client navigation, focus moves to the H1 (`tabIndex={-1}`). `head()` sets the title.
- Tables (`DataTable`):
  - `<caption>`
  - sort controls are `<button>` inside `<th>`, and the `<th>` carries `aria-sort`
  - the item name is the link (no row click handlers)
  - numbers right-aligned
  - narrow screens: the scroll wrapper gets `role="region"`, `tabIndex=0` and `aria-label="{caption}, scrolls sideways"`
- Charts: `<figure>`/`<figcaption>` summary, SVG `role="img"` + `aria-label`, `accessibilityLayer`, and a "Show as table" disclosure. Series differ by dash style and direct labels, not only by colour.
- Market map: the List view table is the operable path. It comes before the map in DOM order.
- Item statistics: every card is a `ChartFigure` with a caption summary and a "Show as table" disclosure, including the two SVG heatmaps. Card 1's two axes each carry a visible title, and its measures differ by mark (line and bars). Card 2's regions differ by dash, width and end label as well as colour. Heatmap dots encode the value twice, by size and by colour, and carry a 1px outline so a near-median dot is still visible. Each range `Select` has an accessible name naming its card, and changing it announces nothing beyond the updated caption (the figcaption is not a live region, so four cards don't talk over each other).
- Mover bars: each chart is a `<table>` with a `<caption>`, the item name is a `<th scope="row">` link, the bar is `aria-hidden`, and the value is a `<Delta>` with its sr text, so the table reads correctly with the bars ignored.
- Wowhead tooltips are hover-only decoration from a third-party script. Nothing on the page depends on them, the inserted icons are background images inside our links (the link name stays our text), and blocking the script changes nothing but the icons.
- Direction is never colour alone: a glyph, a sign and sr text ("up 12.4 percent"). Coin colours always keep their letters.
- Direction lives on numbers, status lives in boxes. Status is never colour alone either: every success, warning, info or destructive message has an icon and a word.
- Icons are always decorative (`aria-hidden`, `translate="no"`). An icon-only control names itself with `aria-label` or sr-only text, for example `<button aria-label="Open menu"><Icon name="menu" size={20} /></button>`.
- Heatmaps: the cross-region and day-by-day heatmaps are `<table>`s with `<caption>`, `<th scope="col">` and `<th scope="row">`, and no `role="grid"` or `tabindex` on cells (§5). Every cell's visible text carries direction without colour, and `Delta` or `Money` supplies the sr text. Tab order: controls, sort buttons, item links in row order, the 60-day tiles, then the day-by-day item links. After a re-sort, focus stays on the pressed sort button and a polite live line reads the §7 sort announcement. In forced colors the backgrounds drop, the numbers stay, and `.heat-cell`'s transparent border becomes visible. Inside a `.heat-cell`, `Delta` and `Money` take the `binInk` colour instead of `--up`/`--down`/coin tokens (§4 CSS), because those tokens are only checked against the surfaces, not against `--div-*` fills. Every `DivergingLegend` prints each bin's range as text, so no colour has to be read by hue. WP0's `contrast.test.ts` also asserts `binInk` against all 9 `--div-*` fills at ≥4.5:1 in both themes, since heatmap cells print 13px text, not the 12px bold tile labels the market map check covered.
- Live regions: the item count is `aria-live="polite"`, updated after the debounce settles. Loading uses `aria-busy`. The stale banner is `role="status"`. Nothing is `assertive`.
- Targets: at least 24×24 everywhere. 44×44 on touch for nav, region links, the realm button, pager, the statistics range selects, the mover toggles and info buttons.
- Info definitions open in a **Popover** (tap and keyboard; name: "What is {label}?"), never a hover-only tooltip.
- Escape closes popovers and the palette and returns focus to the trigger. The palette's combobox, listbox and live count follow §6 Command palette. Only the dialog and sheet trap focus.
- The region switch is links, so it is explicit navigation (3.2.2).
- Reflow at 320px and at 400% zoom. The only exception is the table side-scroll.
- Motion: only opacity and transform, plus one exception: the 120ms icon FILL transition (`font-variation-settings`), which is cheap on 16 to 20px glyphs. 120ms hover, 180ms popover/tab, 240ms sheet. No page reveals, count-ups, chart draw-ins or shimmer. Reduced motion is handled in the CSS block.
- Theme: `localStorage.theme` (`light`|`dark`, otherwise system) is read by an inline head script (`<ScriptOnce>`, see §2 Full-document SSR) inside try/catch before paint. This is the only browser storage. Context lives only in the URL.

---

## 10. Non-goals

- **No CSV/JSON export, download button, copy-table feature, public API or feed** (TSM terms). No endpoint returns more than 100 distinct items.
- No TSM branding or logo, and no fetching of tradeskillmaster.com. No fetching TSM from request handlers.
- No accounts, alerts, watchlists, shopping lists, crafting calculators or compare view.
- No realm column on the Heatmaps page and no sequential "activity" ramp (v1). The only realm heatmap is the hourly one in item statistics card 3.
- No self-hosted or proxied item icons. Icons come only from Wowhead's official tooltip script, loaded client-side as progressive enhancement (§5), and the layout never depends on them.
- No item slugs in URLs, no localised UI, no viewer-locale formatting.
- No guessed or probed realm lists. `realms.ts` is filled by hand.
- No realm-scoped Market page (sales data is region-only).
- No infinite scroll and no client-side full-dataset tables.
- No region intraday history: one snapshot per region per UTC day. Realm rows keep every scan, because realm files update every few hours.
- No view or query range beyond 90 days, and no "All" range. Older rows stay in D1 and the R2 archive, unused by the UI in v1.
- No public access to the R2 archive: no route, custom domain, `r2.dev` URL or signed link serves it, and the Data log shows metadata only.
- No rebuild-from-archive script in v1. The archive layout (§3 Ingest step 7) is what such a script will read later.

---

## 11. Build plan

Every package follows `CLAUDE.md`: TDD, `pnpm test && pnpm typecheck && pnpm lint && pnpm build` green, and one Conventional Commit per concern. Files outside a package's list are read-only for it. Changes to shared code go to the foundation owner.

**Ownership hand-off.** WP0 creates some files as stubs that a later package then owns: the route stubs (including `src/routes/$region/heatmap.tsx` for WP5), `src/components/search/site-palette.tsx`, `src/components/not-found.tsx` and `src/components/error-page.tsx`. When WP0 merges, ownership of each stub passes to the package named below, and WP0 never touches it again. No file has two owners at the same time.

### WP0 Foundation (must merge first)

Owns:
- `src/styles.css`, `src/routes/__root.tsx` (font and icon links, §4; mounts `WowheadTooltips`, `<TanStackDevtools>` and `<SitePalette/>`), `src/router.tsx`, `tsconfig.json`, `package.json` (scripts, deps, engines; `pnpm remove lucide-react nitro cmdk`; add `@cloudflare/vite-plugin`, `wrangler`, `@cloudflare/vitest-plugin`, `@tanstack/react-query`, `@tanstack/react-router-ssr-query`, `@tanstack/react-pacer`, `@tanstack/react-hotkeys`, the four devtools panels from §2 and `jiti`, every `@tanstack/*` pinned exactly), `pnpm-lock.yaml`, `.gitignore` (add `.seed/`, drop `data/` and `.nitro`), `eslint.config.ts` and `prettier.config.ts` (renamed from the scaffold's `.js` files: ESLint 9.39 loads a TS flat config through `jiti`, which must be a direct devDependency because pnpm only hoists it by accident today, and Prettier 3.10 loads `prettier.config.ts` through Node 22's built-in type stripping; drop the two `.js` names from the ESLint ignores)
- Cloudflare runtime and config (§3 Deployment): `vite.config.ts` (Cloudflare plugin before `tanstackStart()`, prerender config), `wrangler.jsonc` (D1 `DB`, R2 `ARCHIVE`, both crons), `worker-configuration.d.ts` (generated by `pnpm cf-typegen`, committed), `src/server.ts` (custom entry: `fetch` through the edge cache, `scheduled`), `vitest.config.ts` (the `server` and `web` projects), `migrations/**`
- `scripts/**`: `seed-local.ts`, `seed-synthetic.ts`, `guard.ts` (the local-only checks), plus `guard.test.ts` and `wrangler-config.test.ts`
- `src/components/ui/**`. WP0 runs `pnpm dlx shadcn@latest add` once for every primitive v1 needs: button, badge, card, chart, dialog, popover, select, sheet, skeleton, table, tabs, toggle-group, tooltip, separator. It then makes the §4 Icons hand-edits once (lucide to `<Icon>`, semantic button and badge variants). Other packages that need a new primitive ask WP0, so no two packages run the CLI or edit the lockfile in parallel
- `src/config/**`: `regions.ts` (codes, names, full names), `realms.ts` (empty typed list plus `realmsFor(region)`)
- `src/lib/**`: `utils.ts`, `search.ts` (schemas, including `heatmapSearch`, `itemSearch`, `StatRange`, `MoverBy`), `money.ts`, `format.ts` (pct, UTC dates, plurals), `bins.ts` (diverging bin plus ink), `median.ts`, `heatmap.ts` (`sortHeatRows`, `spreadOf`, `indexCells`), `icons.ts`, each with tests, plus `contrast.test.ts`
- `src/server/**`: `db/client.ts`, `edge-cache.ts`, `ingest/{csv,archive,ingest,jobs}.ts`, `queries/*.ts` (including `heatmap.ts`, the `by`-aware movers and the 90-day item history), `fns/*.ts` (every fn in §2 with exported return types and its `queryOptions` factory, including `heatmap.ts` and `imports.ts` for `getImportLog`), `types.ts` (including `HeatCell`, `HeatRow`, `HeatmapResult`, `DailyChange`, `MoverRow`, `ItemHistory`, `ImportLogRow`), `test/{apply-migrations,reset}.ts`, plus tests
- route skeletons:
  - `src/routes/$region.tsx` (full: validation, retain middleware, status loader, context bar, stale banner, Outlet)
  - stub files for every other route listed in §2, each rendering its H1 with `ssr: true` and its final `validateSearch`, so the route tree and `<Link>` types compile (hand-off to WP1 to WP5)
- `src/components/not-found.tsx` and `src/components/error-page.tsx` stubs, wired in `src/router.tsx` as `defaultNotFoundComponent` and `defaultErrorComponent` (hand-off to WP4). WP0 also owns the status plumbing: `notFound()` gives 404, `$region.tsx` gives 503 on `hasData: false`, and an uncaught loader error gives 500
- shared components in `src/components/`: `money.tsx`, `delta.tsx`, `freshness.tsx`, `credit.tsx`, `site-header.tsx`, `site-footer.tsx`, `region-nav.tsx`, `theme-toggle.tsx`, `context-bar.tsx` (realm popover and empty state, faction toggle), `stale-banner.tsx`, `state-panel.tsx` (empty/error/404 layouts), `section-boundary.tsx`, `data-table.tsx` (TanStack Table v9 wrapper: caption, aria-sort header buttons, scroll region, sticky first column, money-aligned cells, `columnDef.meta.cellClassName`, dim on busy), `chart-figure.tsx` (figure, caption, ClientOnly skeleton with a `clientOnly={false}` escape for SVG heatmaps, table toggle), `info-popover.tsx`, `wowhead-link.tsx`, `item-link.tsx` (with `data-wowhead` and the inner name span, §5), `wowhead-tooltips.tsx` (client-only script loader and `refreshLinks` on navigation), `icon.tsx`, `diverging-legend.tsx`, `glossary.ts` (copy from §7). `site-header.tsx` and its mobile sheet carry the Heatmaps link, and `delta.tsx` has `vsMedian` and `compact`
- `src/components/command-palette/**`: the generic palette core ported from wepublish (§6): `command.ts` (types), `fuzzy-match.ts`, `search-commands.ts`, `group-matches.ts` with their ported specs, `command-palette-provider.tsx` (state plus `useHotkey('Mod+K')`), `command-palette.tsx` (Dialog, combobox, grouped listbox, `<mark>` highlight, keys, live count) and `command-palette-trigger.tsx` (`formatForDisplay`), plus component specs, and a `src/components/search/site-palette.tsx` stub that mounts the provider with an empty command list (hand-off to WP4). The core knows nothing about routes or items: commands and extra groups come in through the provider. `allowedCommands` and the i18n `toCommand` are not ported. `src/router.tsx` holds the `QueryClient` and `setupRouterSsrQueryIntegration`, and `__root.tsx` the devtools panels (§2)

Acceptance:
- `pnpm db:migrate:local` applies `0001_init.sql` cleanly, then `pnpm db:seed` (with the us and eu CSVs in `.seed/`) and `pnpm db:synth` fill local D1. With `pnpm dev` running, `curl -s localhost:3000/us` returns 200 and contains the name of the first Hottest row for us (the top `getHottest({ region: 'us', by: 'gold' })` result on local D1; the first CSV row may have an empty name or fail the liquidity gate), and `wrangler d1 execute credit-sylvanas-prices --local --command "SELECT count(DISTINCT day) FROM region_snapshots WHERE region='us'"` prints 90
- `runIngest` against the fixtures through a stub fetch is green on Miniflare D1, including every §3 ingest case (archive key and hash, `import_id`, ETag reuse after a failure, the 1,000-row chunking, no deletes)
- `wrangler-config.test.ts` finds both cron constants in `wrangler.jsonc`, the `runScheduled` tests pass, and after requesting `/cdn-cgi/local/scheduled?cron=15+*/3+*+*+*` under `pnpm dev` (empty `realms.ts`) the local `imports` table has no realm rows
- `guard.test.ts` shows both seed scripts refuse `--remote`, `CI` and a `"remote": true` binding
- after `pnpm build`, `grep -rE "region_snapshots|cloudflare:workers|D1Database" dist/client` finds nothing
- every server fn has a query test, and every query in §3 has a test on Miniflare D1 that also seeds a row 91 days old and asserts it is not returned
- `getImportLog`'s test asserts its rows carry no `source_url`, `r2_key` or `etag` field, and `getRegionStatus`'s test asserts it issues no statement against a snapshot table (spy on `db.prepare`)
- a test on `edge-cache.ts` shows a `public` 200 GET is put in the cache and a `no-store` 503 or a `Set-Cookie` response is not
- `src/lib/contrast.test.ts` (parsing `styles.css`), `src/lib/icons.test.ts` (sorted names, no `lucide-react` anywhere) and the `binInk` test pass
- `grep -rL "ssr: true" src/routes --include=*.tsx` lists only `__root.tsx`
- `pnpm build` writes prerendered `index.html` and `about/index.html` into the client output under `dist/`, and `pnpm exec wrangler deploy --dry-run` packages the Worker with the `DB` and `ARCHIVE` bindings and both crons listed
- the ported `fuzzy-match`, `search-commands` and `group-matches` specs pass, and a palette component spec covers Mod+K toggle, arrow wrap-around, Home/End, Enter and the status count
- after `pnpm build`, `grep -rlE "TanStackDevtools|QueryDevtools|FormDevtools|PacerDevtools|HotkeysDevtools" dist` finds nothing, and `git ls-files '*.js' '*.mjs' '*.cjs'` lists nothing
- `pnpm typecheck` passes with `worker-configuration.d.ts` included, and `grep -rniE "nitro|node:sqlite|DATABASE_PATH|ingest_runs|\.output" src scripts vite.config.ts package.json` finds nothing
- `grep -rniE "\bDELETE\b" src/server/ingest` finds nothing

### WP1 Market page

Owns `src/routes/$region/index.tsx` and `src/components/market/**`: `hottest-table.tsx`, `mover-bars.tsx` (both charts, the Measure and Window toggles, the `sales` + `vs_hist` fallback), `market-map.tsx` (HTML tile treemap and list view, layout in `treemap.ts`; it imports WP0's `DivergingLegend` and does not edit it), `market-map-skeleton.tsx`.

Acceptance: the SSR HTML of `/us` (on a seeded DB) contains the Hottest rows and both mover tables with item links before any client JS runs. In the raw response body of `/us`, the market-map skeleton markup appears before the first market-map tile label, and both are present (the map streamed into the same response). On a 1-snapshot DB the d1/d7 windows are disabled with the §8 copy, Popularity shows its empty state, and there is no Change column. `?hot=bogus&by=evil` renders `gold` and `price`. `?by=sales&movers=vs_hist` renders the d7 (or d1) data with the vs-avg window disabled. Component tests cover bar widths against the chart max, a chart with fewer than 10 rows, an empty chart, and that bars are `aria-hidden` while each row's `<Delta>` carries sr text. The List view toggle comes before the map in DOM order.

### WP2 Items browse

Owns `src/routes/$region/items/index.tsx` and `src/components/items/**`: `items-search-input.tsx` (debounced, URL-bound), `items-table.tsx` (column defs over `DataTable`, realm columns), `pager.tsx`, `items-empty.tsx`.

Acceptance: `?sort=evil&page=-3` renders the defaults, and default values are stripped from generated links. Sorting a header changes the URL and sends a new `listItems` call, with no client-side sort. Every §8 Items state (no results, numeric miss, page past end) has a component test. The `aria-live` count updates once per settled query.

### WP3 Item detail

Owns `src/routes/$region/items/$itemId.tsx` and `src/components/item/**`: `price-block.tsx`, `region-strip.tsx`, `realm-prices.tsx`, `item-not-found.tsx`, `stats-grid.tsx` (grid, H2, skeleton), `stat-card.tsx` (card shell with the range `Select`), `value-quantity-card.tsx` (card 1), `region-compare-card.tsx` (card 2), `dot-heatmap.tsx` (cards 3 and 4, daily and hourly layouts), and `stats.ts` (range filter, weekday and hour bucketing, median, dot radius, summary sentences) with `stats.test.ts`. `price-chart.tsx` and `price-calendar.tsx` are not written.

Acceptance: the SSR HTML contains the item name in `<title>` and `<h1>` and the market value. History streams in, and the SSR HTML contains both heatmap SVGs once it has. `/us/items/abc` and `/us/items/0` return 404. `?mvRange=1y&heatRange=x` renders the defaults, and defaults are stripped from links. Changing any of the four ranges sends no server-fn request. `stats.test.ts` covers the 7d/30d/90d cut-offs, ISO-week columns across a month boundary, hour columns built from the scan hours present, the median and radius clamp, and every summary sentence. Component tests cover card 1 with 1 point, 2–6 points and a realm (no bars, one axis); card 2 with one region; a heatmap with 6 points (empty state) and 7 points (grid); the hourly switch at 7 realm days; card 4 with all-zero sales; and that each card's table toggle lists the same rows the chart draws.

### WP4 Shell pages and search

Owns:
- `src/routes/index.tsx`, `src/routes/about.tsx`, `src/routes/$region/realms.tsx`
- `src/components/search/**`: the website's palette commands (`site-commands.tsx`: Navigate, Region, Realm, Theme) and the live Items group (`item-search-group.tsx`: `searchItemsQuery` through TanStack Query, Pacer debounce, rows with `ItemLink`/`<Money compact>`/sold-day, pending, empty and failed states, Enter navigates), mounted into WP0's `CommandPaletteProvider` from `__root.tsx` through one `<SitePalette/>` component that WP4 owns
- `src/components/realms/**`
- `src/components/not-found.tsx` and `src/components/error-page.tsx` (the content; WP0 has already wired both)
- `src/components/about/**` (`data-log.tsx`)

Acceptance: `/` and `/about` are prerendered, the prerendered `about/index.html` contains the Data log skeleton and no import rows, and both pages render with an unmigrated local D1 (the Data log then shows its failed state, the page stays 200). Component tests cover the Data log with rows, empty and rejected. Against the built Worker (`pnpm build && pnpm preview`), `curl -sI` gives 404 for `/xx`, `/us/items/0` and `/us?realm=nope`; 503 for `/us` on a migrated D1 with no imports; and 500 for `/us` on an unmigrated D1. Each of those bodies contains the site header, the footer credit link and no stack trace. With `realms.ts` empty, `/us/realms` shows the §8 empty state and `?ruleset=xyz` falls back to `all`. In the palette, typing an item name shows the Items group after the debounce with one `searchItems` request per settled query, arrowing to a result and pressing Enter navigates to item detail, a Region command keeps the current page, and Escape returns focus to the trigger. The About page has the credit link, the not-affiliated note and the "No API or downloads" sentence.

### WP5 Heatmaps

Owns `src/routes/$region/heatmap.tsx` and `src/components/heatmap/**`: `cross-region-table.tsx`, `momentum-grid.tsx`, `daily-change-table.tsx`, `daily-change-skeleton.tsx`, `heatmap-controls.tsx`. It runs in parallel with WP1 to WP4, since no file overlaps.

Acceptance: on a seeded 1-snapshot DB, the SSR HTML of `/us/heatmap` contains the cross-region table with numbers and the 60-day list before any client JS runs, and Day by day shows "Daily changes start on…". The day-by-day table sits in its own `<Suspense>` with `DailyChangeSkeleton` as the fallback (`daily-change-section.tsx`), and a component test holds the query pending to show the skeleton ("Loading daily changes…") and then resolves it to show the table. Whether the skeleton reaches the SSR HTML depends on whether the prefetch finished first, so no acceptance check relies on that timing. `?n=7&sort=evil&metric=x` renders the defaults, and defaults are stripped from links. Changing `sort` or `metric` sends no server-fn request, and changing `n` sends one `getHeatmap` and one `getDailyChange`. Component tests cover the one-region panel, a hatched missing cell, spread sort with nulls last and the `aria-sort` value. `grep` finds no `role="grid"` and no `tabindex` on heatmap cells.

### Interfaces frozen at WP0 merge

`src/lib/search.ts` schemas (including `heatmapSearch`, `itemSearch`, `StatRange`, `MoverBy`), `src/server/types.ts` row types (including the heatmap types, `MoverRow` and `ItemHistory`), server fn signatures (§2, including `getImportLog`), the `runIngest`/`runScheduled` signatures (with the `R2Bucket` argument), the R2 key layout, the `queryOptions` factory names and keys, the command palette `Command` type and provider props, `Money`/`Delta` (including `vsMedian` and `compact`)/`DataTable`/`ChartFigure` (including `clientOnly`)/`StatePanel`/`DivergingLegend`/`Icon`/`ItemLink` props, `ICON_NAMES`, the token names in `styles.css` (including `--region-*` and `--font-display`), the D1 schema in `migrations/0001_init.sql`, and the cron constants. A package that needs a new icon asks WP0 to add the name. Changing one requires a foundation PR that every package rebases on.

## 12. Per-house rebuild (decided 2026-11-30)

Every page becomes specific to one auction house: region, ruleset and faction. This section overrides §2, §5 and §6 wherever they assume region-wide data. Forever has one house per ruleset and faction (`src/config/auction-houses.ts`, `src/config/realms.ts`).

### Decisions

- **URLs:** `/{region}/{ruleset}/{faction}/...`, for example `/eu/pvp/alliance/items/12363`. The ruleset segment is the TSM slug (`pvp`, `normal`, `roleplay`, `roleplay-pvp`), never the `rp`/`rp-pvp` code: `RealmConfig.ruleset` goes, and labels key on the slug. Unknown segments throw `notFound()`, never a 307.
- **Remembering:** region, ruleset and faction live in localStorage (one store replacing `last-region.ts`). They never feed SSR, canonical URLs or the prerendered `/`.
- **Entry points:** `/` and `/{region}` render a ruleset and faction chooser on the server. On the client, a remembered house sends the visitor straight on. The response is the same for every viewer, so the edge cache stays valid.
- **Old URLs:** `/{region}/...` paths without a house, including `?realm=&faction=`, redirect with 301 to the house in the query when one is given, and otherwise to the chooser with the target path kept, so the choice lands on the page the link meant.
- **Sales stats stay, labelled region-wide:** sold per day, sale rate and average sale price exist only in TSM's region file. They keep coming from `region_snapshots` and every place that shows them says it covers all rulesets of the region. Everything else is per house.
- **Per-house sources:** TSM ruleset files (`realm_snapshots`, one scan per UTC day in D1, every scan archived in R2) give market value, historical and recent price. Blizzard (`ah_items` live, `ah_daily` daily) gives lowest buyout and quantity listed. History starts 2026-11-30 (Blizzard) and 2026-12-01 (TSM), so every chart and heatmap needs an honest "history starts on …" state.
- **Data present:** a house page answers 503 only when the house has neither a ruleset scan nor an auction snapshot.
- **Saved items** (Recent, Favourites) gain the house. Old entries without one keep working through the chooser.

### Metric map

| Today (region) | Per house |
|---|---|
| Market value, historical | `realm_snapshots.market_value`, `historical` (TSM, daily) |
| Recent value | `realm_snapshots.recent` |
| Lowest buyout, quantity | `ah_items` (live), `ah_daily` (history) |
| Sold per day, sale rate, avg sale price | unchanged from `region_snapshots`, labelled region-wide |
| Gold volume (mv × sold/day) | mv (house) × sold/day (region), labelled as an estimate |
| Movers d1, d7, vs 60-day | from `realm_snapshots` market value per house |
| Cross-region heatmap | the same ruleset and faction in the other region |

### Work packages

Each package is TDD, passes the gate, is one commit and is deployed before the next starts.

- **WP-H1 Routing and house context.** House layout route `src/routes/$region/$ruleset/$faction.tsx` (param validation, house status, context bar with a house switcher, stale banner); move every page under it unchanged, still on region data; chooser at `/` and `/$region`; 301s from old URLs; one localStorage store for region, ruleset and faction; palette, region nav, `ItemLink` and every `to`/`from` path; saved items with the house; drop `contextSearch`, `retainSearchParams` and the `realm`/`faction` search params (also from the edge cache's known params); sitemap and `llms.txt` per house; `seo.ts` breadcrumbs.
- **WP-H2 Item page.** Done 2026-12-01: house TSM and Blizzard values, region-wide sales block, 200 "not on this house" state (also when only the same house in the other region has it), houses table with links, migration 0004 and `db:synth` per house. `getItem`/`getItemHistory` per house: TSM current and history from `realm_snapshots`, live price and quantity from `ah_items`/`ah_daily`, region sales labelled. Migration `0004` with an item index on `realm_snapshots` and `INDEXED BY` pins in `plan.test.ts`. Houses table highlights the current house; the region strip becomes the same house in the other region. Remove `RealmPrices` and the realm query paths.
- **WP-H3 Items list and search.** `listItems` per house: sort by market value, historical, lowest buyout, quantity listed, plus region sales columns labelled. Search ranking moves off region sales onto house data.
- **WP-H4 Market page.** Hottest, movers, rising and the market map per house, with the metric map above. Sections that need history show their wait state until enough days exist.
- **WP-H5 Heatmaps.** Momentum, daily change and the cross-region table per house.
- **WP-H6 Freshness, realms page and docs.** House-scoped status and stale thresholds (TSM daily, Blizzard hourly), the realms page as the house overview, `db:synth` for `realm_snapshots` and `ah_daily`, About, privacy, `HOW-IT-WORKS.md`, `CONTEXT.md`, agent docs.
