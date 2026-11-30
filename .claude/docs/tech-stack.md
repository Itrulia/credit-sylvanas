# Tech stack

Align suggestions with this stack unless asked otherwise. TanStack first:
before adding any dependency, check whether a TanStack library covers it
(Query, DB, Table, Form, Virtual, Pacer, Store, Hotkeys, Ranger, Charts) or
the Workers runtime does. Check npm (`npm view @tanstack/<name>`), not memory:
TanStack ships new libraries often, and recharts was picked here because
TanStack Charts (1.0 in Oct 2026) was assumed not to exist.

- TanStack Start (`@tanstack/react-start`) on Vite 8, React 19, strict
  TypeScript, pnpm. Everything is `.ts`/`.tsx`, config included; no
  hand-written `.js`.
- Cloudflare Workers through `@cloudflare/vite-plugin` and `wrangler.jsonc`
  (`main: "@tanstack/react-start/server-entry"`, `nodejs_compat`), on
  Workers Paid.
- Cloudflare D1 behind the binding `DB`, no ORM, async only
  (`prepare().bind().all()/first()/run()`, `batch()` for bulk writes).
  Cloudflare R2 bucket `credit-sylvanas-tsm-archive` behind `ARCHIVE`, private.
- TanStack Router (file-based, `src/routes`), Query with
  `@tanstack/react-router-ssr-query`, Table, Form, Pacer (debounce),
  Hotkeys (`useHotkey`); zod v4.
- TanStack Charts (`@tanstack/charts`, React adapter at
  `@tanstack/charts/react/tooltip`) for the item page's line and bar charts.
  It renders SVG on the server, so charts are in the first HTML; the
  heatmaps, mover bars and market map stay plain HTML. Its docs ship in
  `node_modules/@tanstack/charts/docs` (start at `llms.txt`).
- Tailwind CSS 4, shadcn/ui (new-york, Radix). Dialogs are shadcn `Dialog`;
  cmdk is not used.
- Paraglide JS 3 (`@inlang/paraglide-js`, messages in `messages/en.json`,
  plugin `@inlang/plugin-message-format` loaded from `node_modules`, so
  compiling never fetches a CDN).
- Vitest 5, ESLint 9 (`@tanstack/eslint-config`), Prettier 3.

`@tanstack/*` are pinned to exact versions. Start 1.169.x
peers `vite >= 8`.

## Client data

All client reads go through TanStack Query. Each server fn file in
`src/server/fns/` exports a `queryOptions()` factory next to the fn. Loaders
`ensureQueryData` what the first HTML needs and `prefetchQuery` (no await)
for streamed sections; components read with `useSuspenseQuery` under
`<Suspense>`. `src/router.tsx` builds a `QueryClient` per request, puts it
in router context and calls `setupRouterSsrQueryIntegration`. Data changes
daily, so `staleTime` is long. Client-initiated reads (palette item search,
the About data log) reuse the same factories.

## Data, retention and schedule

D1 keeps one row per (region, itemId, snapshot day), plus every realm scan.
Nothing is ever deleted: no prune step, no `DELETE` in ingest. The UI never
shows more than 90 days and every history query clamps to the last 90 days
server-side. Every fetch attempt gets a row in `imports` (provenance:
source URL, R2 key, ETag, `updatedAt`, row count, SHA-256, status), and
snapshot rows point at it through `import_id`. Each new TSM file is also
gzipped into R2 under `forever/{region}/...{updatedAt}.csv.gz` and kept
forever, never served publicly. About shows a public data log of import
metadata only.

Schema changes are SQL files in `migrations/`, never DDL from app code. Paid
limits that shape the code: 10 GB per database, 50M rows written per month
included, 30 s CPU per invocation.

Ingest is the Worker's `scheduled` handler. A custom server entry exports
`{ fetch, scheduled, queue }`, and Cron Triggers in `wrangler.jsonc` call it every hour
(minute 50) for region files, since TSM publishes EU and NA at different
times and an unchanged file is a 304, and every 3 hours for the ruleset
realm files in `src/config/realms.ts`. Every new realm file is archived in R2,
but only the first scan of each UTC day is written to D1 (later ones are
logged as `skipped`, "archived only"): storing every scan would cost about
29M row writes a month. Cron strings live in `wrangler.jsonc`
and [DESIGN.md](../../docs/DESIGN.md) §3.

Auction house listings come from the Blizzard API
([external-services.md](external-services.md)). A `*/5` cron queues one
message per active house on the `credit-sylvanas-ah` Cloudflare Queue
(`AH_QUEUE`, `max_batch_size: 1`), and the Worker's `queue` handler ingests
one house per invocation (`src/server/ingest/blizzard.ts`): conditional GET,
summary per item (lowest unit buyout, quantity, listings), then one D1 batch.
Items whose cheapest buyout is under 1s are not stored, so the item page says
"not tracked" rather than "no listings" when TSM prices one under 1s. `ah_items` holds the
latest summary and is only rewritten when the lowest buyout changes or the
quantity moves by 25% or reaches or leaves zero (89% of a big house's items
change quantity every hour, which would pass the 50M included row writes); `ah_daily` keeps the first snapshot of each UTC
day; `ah_snapshots` logs every snapshot fetched (a 304 writes nothing). The
cron queues nothing while the Blizzard secrets are unset.

## Dev only

`<TanStackDevtools>` in `__root.tsx` carries the Router, Query, Form, Pacer
and Hotkeys panels and renders only under `import.meta.env.DEV`. It must not
reach the production bundle; grep `dist/` after a build.

## Local dev

`pnpm dev` runs the Worker in Miniflare with local D1 and R2 under
`.wrangler/`. Apply migrations with
`pnpm exec wrangler d1 migrations apply DB --local`, then seed from CSVs on
disk (`pnpm db:seed`, files in `.seed/` named `forever_{region}_region_items.csv`),
then optionally `pnpm db:synth` for 89 days of fake region history plus 90 days of per-house ruleset scans and Blizzard rows for the 500 most sold items (it skips house days that already have a scan). Dev never
downloads TSM files. Build scripts for `workerd` and `sharp` are allowed in
`pnpm-workspace.yaml` (`allowBuilds`), which pnpm 12 reads instead of
`package.json`.

## Env, secrets and deploy

`.env` is committed and holds public values only. `BLIZZARD_CLIENT_ID` and
`BLIZZARD_CLIENT_SECRET` are Worker secrets (and `.env.local` lines). `VITE_CONTACT_EMAIL` is the only contact shown on `/impressum` and `/privacy` (prerendered); while it is empty both pages say contact details are pending and `vite.config.ts` logs a warning. Never fill it with a guessed address. Secrets go in `.env.local`,
`.env.prod` or `.dev.vars`, all gitignored. Deploy only from a clean
checkout of `main` after the full gate passes there: run
`pnpm db:migrate:remote`, then `pnpm run deploy`. To run an ingest job
outside its cron, `pnpm ingest:prod [region|realm]` posts to the Worker's
`/__ingest` with `INGEST_TOKEN` from `.env.local` or `.env.prod` (never
`.env`, which is committed); the same value must be set
as a Worker secret (`wrangler secret put INGEST_TOKEN`), and without it the
endpoint answers 404. It prints every file's result and exits 1 when one
failed. Don't run it while the cron runs (minute 50 of every hour for regions) or twice at
once: nothing serialises ingest runs, so two overlapping runs both download
the new file and both record an import. Never deploy from a
working tree with uncommitted changes, and never run `wrangler login`.
