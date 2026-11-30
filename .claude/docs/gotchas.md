# Gotchas and load-bearing constraints

Things that look like cleanup and aren't, plus failures that cost real
time. Add entries with the template at the bottom.

### Vitest has its own `vitest.config.ts` on purpose

Don't merge it back into `vite.config.ts`. Under the app config, vitest loads
the devtools, runtime and tanstackStart plugins, which crashed it with
`ReferenceError: module is not defined` at `react/index.js` and left Vite
servers hanging. The Cloudflare plugin stays out for the same reason.
The separate config keeps `resolve.tsconfigPaths` and two projects: `server`
runs `cloudflareTest()` with Miniflare configured inline (pointing it at
`wrangler.jsonc` would pull in the Start entry), `web` runs in Node.
Component specs that need a DOM set `// @vitest-environment jsdom` per file.

### TSM rows can have an empty name

About 4% of the real us and eu region rows (2026-11-22) have `name` empty, so
the CSV schema accepts `''`. Ingest never lets an empty name overwrite a
known one, and the UI renders `itemName()` from `src/lib/wowhead.ts`
(`Item #id`). Requiring a name failed the whole file at the 1% bad-row limit.
Pinned by `csv.test.ts` and `ingest.test.ts`.

### Invalid search params answer 307, valid defaults don't

`?hot=bogus` or `?n=7` falls back through `.catch()`, the router writes the
canonical URL and SSR answers 307 to it. A URL with valid or no params
answers 200. Keep `.default(d).catch(d)` and `stripSearchParams` together.

### The scaffold's shadcn files imported `cn` from an npm package

They said `import { cn } from "cn"` (an unrelated package). WP0 pointed them
at `#/lib/utils` and removed the package. Check the import after any
`shadcn add`.

### `pnpm dev` takes the next free port

Vite falls back to 3001 and up when 3000 is busy (it prints the URL). Curl the
printed port, and the local cron path on it:
`/cdn-cgi/local/scheduled?cron=15+*/3+*+*+*`.

### ESLint ignores build output, `routeTree.gen.ts` and `src/components/ui/`

The build lands in `dist/` and Miniflare state in `.wrangler/`. Without the
ignores a stale build gets linted, and the CLI-managed shadcn files fail
`import/consistent-type-specifier-style`, so the folder is ignored instead of
the rule being disabled repo-wide.

### `eslint.config.ts` needs `jiti` as a direct devDependency

ESLint 9 loads a TS config through `jiti`. pnpm only hoists it today because
another package depends on it, so keep it in `devDependencies` or lint breaks
on the next install. Prettier loads `prettier.config.ts` through Node 22's
type stripping and needs nothing extra.

### Vite regenerates `routeTree.gen.ts`

The router plugin rewrites `src/routeTree.gen.ts` on every `pnpm dev` and
`pnpm build`, so hand edits are lost. A missing or renamed route that shows up
as a type error means the tree is stale. Run `pnpm build` instead of editing.

### A 404 from the TSM bucket is normal

The bucket has no index, so an unknown file answers 404. Record it as a
`failed` import and keep the last good data. Probe for a new file name with
`HEAD` requests only, a handful at a time: TSM blocks clients that download
far more often than once per update.

### Server-only code reaches the client bundle unless the boundary is literal

The Start plugin strips server code by removing `createServerFn` handlers and
the literal `server: { handlers: {...} }` property of `createFileRoute`. A
handler built by a factory, or a top-level import of `#/server/db` in a route
file that the component also uses, ships to the browser and fails the build
with `"..." is not exported by "__vite-browser-external"`. Spell the block out
and call a shared function inside it.

### D1 is async and bindings exist per request

Every D1 call returns a promise. `DB` and `ARCHIVE` come from the Worker env
(`cloudflare:workers` in `src/server/db/client.ts`, or the argument passed to
ingest), never from a singleton opened at import time. Ingest writes through
`db.batch()`, because a round trip per row runs past the 30 s CPU limit, and
skips unchanged files to stay inside the 50M monthly row writes.

### Migrations are append-only

`wrangler d1 migrations apply` records applied file names. Editing a file that
already ran does nothing on that database and leaves local and remote schemas
different. Add a new numbered file instead and apply it `--local`; the user
applies `--remote` before deploying.

### Router and Start traps

These come from a production TanStack Start migration in another repo.

- A `.default()` in `validateSearch` causes a 307 on first load, because the
  router canonicalises the URL. Keep the schema free of defaults and apply
  them when reading.
- The 404 status comes from `throw notFound()` in the loader. Rendering a
  "not found" UI without throwing answers 200.
- React 19 hoists `<title>` but does not dedupe, and the first one wins. Set
  the title in exactly one place per route (`head()`), with no default in the
  shell.
- Inline scripts in `head().scripts` re-run on every client navigation. Use
  `ScriptOnce` from `@tanstack/react-router` for one-shot bootstraps that
  must run before paint.
- `new URL('./x', import.meta.url)` for assets turns into a `file://` path
  under SSR. Import the asset so Vite rewrites the URL.

### Dev serves stale HTML after `pnpm db:synth`

The edge cache (`src/server/edge-cache.ts`) keys pages by the latest
`imported` import id, and `pnpm dev` runs it too. `db:synth` adds rows for
older days but no newer import, so the version stays the same and dev keeps
answering the old cached HTML. Restart `pnpm dev`, or stop it and delete
`.wrangler/state/v3/cache`. Never delete that folder while dev is running.

Load-bearing: the version key is what makes production skip stale pages after
an ingest. Don't drop it to fix dev. Nothing guards this.

### A stale Vite optimize cache loads two copies of React

After a dependency change, `pnpm dev` can serve pre-bundled chunks from
`node_modules/.vite` next to fresh ones. Two Reacts then fail hooks with
"Cannot read properties of null (reading 'useContext')", and SSR falls back
to client rendering. Stop dev, run `rm -rf node_modules/.vite`, start again.
Nothing guards this.

### Item-scoped snapshot reads pin `INDEXED BY`

The region sales reads (`SALES_HISTORY_SQL` in `queries/history.ts`,
`REGION_SALES_SQL` in `queries/item.ts`) and the daily change read
(`queries/heatmap.ts`) name `region_snapshots_item`. The per-house reads
(`TSM_SQL`, `HOUSE_HISTORY_SQL`, `OTHER_REGIONS_SQL`) name
`realm_snapshots_item` (migration 0004). D1 has no `sqlite_stat1`, so the
planner picked the `(region, day, item_id)` primary key and read all of a
region's 90 days (about 700k EU rows, 326 ms locally) to return 90 rows, on
every item view and hover preload (2026-11-22). `realm_snapshots`' key leads
with the house, so an item's read across houses has the same problem. The
per-house reads also list every region, ruleset and faction with `IN` (never
`<>` or no filter): only then is the day clamp part of the seek, otherwise
each view reads every row of the item since the first scan, and that grows
forever.

Load-bearing: the `INDEXED BY` clauses, the `IN` lists and migration 0004. Pinned by
`src/server/queries/plan.test.ts`.

### Prerendered pages are `about.html`, never `about/index.html`

`vite.config.ts` sets `prerender.autoSubfolderIndex: false`. With the default
the build wrote `about/index.html`, and the Workers asset layer answered
`/about` with a 307 to `/about/` while the canonical and sitemap said `/about`
(live, 2026-11-22). As `about.html` it serves `/about` with 200 and redirects
`/about/` to it.

Load-bearing: the `autoSubfolderIndex: false` line. Nothing guards this.

### www and plain HTTP are zone settings, not Worker code

Static files and prerendered pages skip the Worker, so `wwwRedirect` and any
protocol check in `src/server.ts` never run for them. Before the zone rules,
`https://www.credit-sylvanas.app/about` and `http://credit-sylvanas.app/`
answered 200. Since 2026-11-22 the Cloudflare zone has a Single Redirect rule
(host `www.credit-sylvanas.app`, 301 to `https://credit-sylvanas.app` plus the
path, query kept) and "Always Use HTTPS" on; both checked with curl.
`run_worker_first` would send every asset through the Worker instead.

Load-bearing: keep `wwwRedirect` as the fallback for Worker paths. Nothing
guards the zone settings.

### Paraglide output must exist before tsc, vitest and eslint

`src/paraglide/` is generated and gitignored. `pnpm test`, `pnpm typecheck`
and `pnpm lint` run `pnpm i18n` first; on a fresh checkout a bare
`pnpm exec tsc` or `pnpm vitest run <path>` fails with `Cannot find module
'#/paraglide/messages.js'` until `pnpm i18n` (or a build) has run. After
editing `messages/en.json`, rerun `pnpm i18n` so types and tests see the
change. The CLI flags in the `i18n` script must match the Vite plugin options.

Load-bearing: `outputStructure: 'message-modules'` (and
`--output-structure message-modules`). Each message is its own module with
plain imports, so vitest runs it without the Vite plugin and the client
bundle only gets the messages it uses. Nothing guards this.

### Item links carry no `data-wowhead` in server HTML

`ItemLink` sets the attribute from the `tagForWowhead` callback ref in
`src/lib/wowhead.ts`. With it in the markup, live `/eu` threw minified React
error #418 now and then (2026-11-22): the Wowhead script loads from a root
effect, and when it is cached it can prepend its icon to links in a streamed
Suspense section (Rising, the market map) before React hydrates that section.
A ref only runs once React owns the node, so the script never sees an
unhydrated link.

Load-bearing: no `data-wowhead` prop on `ItemLink`. Pinned by
`src/components/item-link.test.tsx`.

### The edge cache key carries the deploy id

`pageVersion` in `src/server/edge-cache.ts` keys cached pages by the
`CF_VERSION_METADATA` id plus the latest import. Keyed by the import alone,
the deploy of 2026-11-22 kept serving HTML from the previous deploy for up to
an hour, and that HTML loaded `/assets/index-BxaY5OWe.js`, which answered 404
after the deploy, so the page never hydrated. Workers assets only serve the
current deploy's files.

Load-bearing: the deploy id in `pageVersion` and the `version_metadata`
binding in `wrangler.jsonc`. Pinned by `src/server/edge-cache.test.ts`.

### One auction house per queue invocation

`wrangler.jsonc` consumes `credit-sylvanas-ah` with `max_batch_size: 1`, and
`summarise()` in `src/server/ingest/blizzard.ts` reads listings by hand
instead of through zod. A big house is 24 MB of JSON and took about 47 MB of
heap to parse in Node (2026-11-30); a Worker invocation gets 128 MB, so two
houses in one invocation, or a zod-parsed copy of one, can run out of memory.

Load-bearing: `max_batch_size: 1` and the hand-written checks. Pinned by
`scripts/wrangler-config.test.ts`; nothing guards the memory itself.

### The edge cache keeps `realm`, `faction` and `next`

`canonicalRequest` in `src/server/edge-cache.ts` drops every query param no
route schema knows before render. The pre-house URLs (`/eu/items?realm=pvp&faction=horde`)
are answered by 301 routes that read `realm` and `faction` from the query, so
`legacySearch` stays in `KNOWN_PARAMS` even though no page uses them, and
`chooserSearch` keeps `?next=`. Without them every old house link would 301
to the chooser instead of its house (checked with curl on dev, 2026-11-30).

Load-bearing: `legacySearch` and `chooserSearch` in `KNOWN_PARAMS`. Pinned by
`src/server/edge-cache.test.ts`.

## Adding an entry

```markdown
### <one-line claim, present tense>

<What the code does now, with a file link.> <What failed, with concrete
evidence: the error string, the measured number, the date verified.> <Why the
obvious alternative cannot work.>

Load-bearing: <which lines must not be removed, and what happens if they
are.> Pinned by `<spec>`, or "Nothing guards this."
```

Delete an entry once the constraint is gone.
