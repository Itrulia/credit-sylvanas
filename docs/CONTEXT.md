# Project context (ground truth for all contributors)

**Name: Credit Sylvanas** (a pun on a certain Swiss bank). Use it for the wordmark, `<title>`, meta, package.json
`name` (`credit-sylvanas`), wrangler Worker `name` (`credit-sylvanas`), D1 `credit-sylvanas-prices`, R2
`credit-sylvanas-tsm-archive`, and all copy. The repo folder is still `worgen-of-booty-bay` (do not rename it).
Keep the goblin-ledger / Booty Bay visual vibe; just no old name anywhere in code or copy.
**Domain: `credit-sylvanas.app`** (registered on Cloudflare, same account). wrangler.jsonc routes:
`[{ "pattern": "credit-sylvanas.app", "custom_domain": true }, { "pattern": "www.credit-sylvanas.app", "custom_domain": true }]`
with www 301-redirecting to the apex in the Worker. Canonical URLs, sitemap, og:url and Umami `data-domains` use
`credit-sylvanas.app`. `.app` is HSTS-preloaded, HTTPS only. Edge Cache API works here (not on workers.dev).

Public, login-free price site for **World of Warcraft "Forever"** auction houses, built on
TradeSkillMaster (TSM) public data. Spiritual successor to jpworgen / NexusHub, with much better UI/UX.

## Second data source: Blizzard auction API (decided 2026-11-30)

Live listings per auction house come from Blizzard's World of Warcraft API (namespace `dynamic-forever-{region}`,
`/data/wow/ruleset/1/auctions/{house}` and `/commodities`), polled every 5 minutes with `If-Modified-Since` through a
Cloudflare Queue, one house per invocation. TSM stays the source for market value, sales and history. Houses are
labelled by ruleset: each of the five sets serves one ruleset (PvP 110/113, Normal 111/114, Roleplay 119/120, Roleplay PvP
123/124; set 3 empty; Blackwater skipped), matched against TSM's ruleset files on 2026-11-30. Storage: latest summary per
house and item (rewritten only on change) plus the first snapshot of each UTC day. Details in
`.claude/docs/external-services.md`.

## Data source: TSM public data (verified 2026-11-22)

- Base: `https://public-data.tradeskillmaster.com` — static CSV on Cloudflare R2, no auth, no listing/index.
- Game type for this site: `forever` (vanilla-based item set, item IDs up to ~290k incl. new Forever items).
- Regions that exist for forever: `us`, `eu`, `kr`, `tw`.
- Files used:
  - `forever/{region}/region/items.csv` — updates **daily**. Columns:
    `itemId,name,marketValue,historical,avgSalePrice,saleRate,soldPerDay,updatedAt`
  - `forever/{region}/realm/{realm}-{faction}/items.csv` — updates every few hours. Columns:
    `itemId,name,marketValue,minBuyout,recent,historical,updatedAt` (faction = `alliance` | `horde`).
  - No pets / commodities files for forever.
- All prices in **copper** (1g = 100s = 10,000c). `updatedAt` is identical per file = upstream scan time.
- **Forever "realms" are its rulesets** (found 2026-11-30): TSM's realm files are `pvp`, `normal`, `roleplay` and
  `roleplay-pvp`, each `-alliance`/`-horde`, one auction house each. Realm-level features are driven by ONE typed list
  `src/config/realms.ts` holding those four per region, fetched every 3 hours (each new file archived in R2) with one
  scan per UTC day written to D1.
  Each entry: `{ region, slug, name, ruleset: 'normal' | 'pvp' | 'rp' | 'rp-pvp' }`; factions alliance+horde.
  When the list is empty, realm/faction/ruleset UI shows a clear, honest empty state; region views work fully.
- Fixtures (tiny samples, for tests only): `src/server/__fixtures__/*.csv`.

## TSM terms — MUST follow

1. Credit everywhere data is shown: **"Pricing data from TradeSkillMaster"** linking to https://tradeskillmaster.com.
2. Do NOT sell or republish the data in bulk as a feed/dataset → **no CSV/JSON export, no bulk public API endpoints**.
   Showing prices in the product is fine.
3. Do not present the site as TSM or TSM-endorsed (no TSM logo/branding; add "not affiliated" note).
4. Download each file **at most once per update**. We check hourly via ingest job (owner decision, 2026-11-23; an unchanged file is a 304), with `If-None-Match`/ETag,
   and skip storing when `updatedAt` is unchanged. Never fetch TSM from page or server fn handlers; the only
   request path that may is the token-protected `POST /__ingest`, which runs the cron's ingest job (owner
   decision, 2026-11-22).
5. As-is data; may change format → validate CSV header, fail loudly in ingest, keep last good data.
6. Do NOT fetch tradeskillmaster.com pages (their site bans automated access). Only the public-data bucket.

## Architecture decisions

- TanStack Start (React 19, Vite 8, Cloudflare Workers), file-based TanStack Router in `src/routes`, pnpm.
- Imports alias `#/*` → `src/*`. shadcn (new-york) components in `src/components/ui`, TanStack Charts (`@tanstack/charts`) for line and bar charts.
  TanStack Table + TanStack Form installed. zod v4 for validation (search params, server fn inputs, CSV rows).
- **Library choice: TanStack first.** Before adding any dependency, check whether a TanStack library covers it
  (Query, DB, Table, Form, Virtual, Pacer for debounce/throttle, Store, Hotkeys, Ranger, etc.) and use that. Only if
  none fits, use another library (charts are TanStack Charts since 2026-11-26; recharts was dropped).
- **Client-side fetching goes through TanStack Query** (`@tanstack/react-query` + `@tanstack/react-router-ssr-query`
  for SSR dehydration/streaming). Never raw `fetch`/`useEffect` in components. Pattern: `queryOptions()` wrapping a
  server fn; route loaders `ensureQueryData` (or prefetch without await for streamed sections); components read
  with `useSuspenseQuery`/`useQuery`. Client-initiated fetches (search-as-you-type, per-card chart range changes)
  use the same query options. Data changes daily, so set a long `staleTime`.
- **Hosting: Cloudflare Workers (Workers Paid, $5/month) via `@cloudflare/vite-plugin` + `wrangler.jsonc`**
  (`main: "@tanstack/react-start/server-entry"`, `nodejs_compat`). No Nitro. Swapping the deploy target must
  only touch the db client and the entry/config, never routes or server fns.
- **Storage: Cloudflare D1** (managed SQLite, binding `DB`). Async access only. Local dev uses the same D1
  through Miniflare (the Cloudflare Vite plugin). Schema changes go through `wrangler d1 migrations`.
  History = one row per (region, itemId, snapshot day). **No retention: nothing is ever deleted** (region
  ~1.2 GB/yr; 5 GB included, then $0.75/GB-month). **The UI never shows more than 90 days**: chart ranges
  are 7D / 30D / 90D and every query clamps to the last 90 days server-side.
  Paid limits: 10 GB per DB, 50M rows written/month included, 30 s CPU per invocation.
- **Ingest**: Worker `scheduled` handler (Cron Trigger, hourly for region files; each file is still downloaded once per update) exporting
  `{ fetch, scheduled }` from a custom server entry. Reads TSM CSVs, batches upserts, never deletes history.
  Realm files ingested only for realms in `src/config/realms.ts`. A local trigger path exists for dev.
- **Raw archive: Cloudflare R2** (private bucket `credit-sylvanas-tsm-archive`, binding `ARCHIVE`, no public access).
  Ingest gzips every newly downloaded TSM CSV (only when `updatedAt` changed) and stores it under
  `forever/{region}/region/items/{updatedAt}.csv.gz` (realm files likewise under `realm/{slug}/`). Kept forever.
  Used to rebuild/backfill D1 without re-downloading. Never served publicly (TSM terms forbid bulk republishing).
- **Provenance (full transparency and retraceability)**: table `imports`, one row per fetch *attempt*:
  id, region, kind (`region`|`realm`), realm slug, source URL, R2 key, ETag, TSM `updatedAt`, `fetched_at`,
  row count, SHA-256 of the raw file, status (`imported`|`skipped`|`failed`) + reason. Every snapshot row has
  `import_id` → `imports.id` (no index on it, to keep writes low). Replaces the old `ingest_runs` idea.
  UI shows "Prices from TSM scan {updatedAt}, imported {fetched_at}" on price views, and About has a public
  "Data log" of recent imports (times, rows, status, short hash). No CSV contents or download links are exposed.
- **Server-only boundary**: DB + ingest code lives in `src/server/**` and is only reached through
  `createServerFn` (typed, zod-validated input) or the scheduled handler. The client bundle never imports it.
- Per-route SSR mode chosen deliberately (full SSR + streaming via deferred promises for dashboards,
  `ssr: 'data-only'` for heavy client-only charts where appropriate, static about page).
- Brand colors (from CMYK): oatmilk `#EDE4D3`, forest green `#1D4A35`, tomato red `#F2462E`. **Light theme only: no dark mode.**
- **Tomato is the POP colour: roughly 5-15% of any screen, never more.** Full tomato only for the primary CTA,
  active-nav marker, the single highlighted series/bar (current item, #1 hottest), and hot/new badges.
  Price direction uses a muted pair instead: desaturated brick/rust = pricier, harbor blue = cheaper (plus
  glyph + signed number). Heatmaps use a low-chroma rust <-> blue diverging scale. Oatmilk (surfaces) and
  forest green (ink, primary UI) carry the other 85-95%.
- **Item tooltips/icons/links: Wowhead Forever**, per https://www.wowhead.com/tooltips (read 2026-11-22):
  `<script>const whTooltips = {colorLinks: false, iconizeLinks: true, renameLinks: false, iconSize: 'small'};</script>`
  + `<script src="https://wow.zamimg.com/js/tooltips.js"></script>`, client-side only. Links:
  `<a href="https://www.wowhead.com/forever/item={id}" data-wowhead="item={id}&domain=forever">` (domain param picks
  the game version). Per-link icon size via `data-wh-icon-size`. After client-side navigation re-scan links
  (`WH.Tooltips.refreshLinks()` when present; not documented on that page, guard it). Progressive enhancement:
  layout and names must not depend on it. No server-side scraping of Wowhead (their site blocks bots; 403).

## Error pages (required)

- Custom, on-brand pages with correct HTTP status in SSR, never the framework defaults:
  - **404**: router `defaultNotFoundComponent` + `notFound()` thrown from loaders for unknown region,
    unknown/unsold item id, unconfigured realm/faction, unknown routes. Each says what wasn't found and
    offers the next step (search box, region links, back to Market).
  - **500**: router `defaultErrorComponent` / root `errorComponent` with a retry action (`router.invalidate()`),
    no stack traces in production, error logged server-side.
  - **503**: "Prices not loaded yet" when D1 has no import for the region (first deploy / failed ingest),
    with the last successful import time if any.
- Status codes must reach the response (verify with `curl -I` against the built worker for 404/500/503).
- Keep the 5-15% tomato budget on these pages too; they get the same header/footer and TSM credit.

## Command palette (Cmd/Ctrl+K)

Port the wepublish editor palette (reference copy: scratchpad `wepublish-command-palette/`; pure logic
`fuzzyMatch.ts`, `searchCommands.ts`, `groupMatches.ts` + their specs port almost verbatim). Same behaviour:
`Mod+K` toggle via `@tanstack/react-hotkeys` `useHotkey`, header trigger button showing `formatForDisplay('Mod+K')`,
dialog near the top (shadcn Dialog, not cmdk), combobox input with `aria-activedescendant`, listbox grouped by
section, fuzzy highlight with `<mark>`, Arrow/Home/End/Enter keys, wrap-around, hover selects, visually hidden
`role="status"` result count, key hints footer, reduced-motion aware entrance.
Website commands: Navigate (Market, Items, Heatmaps, About), Region (switch to US/EU/KR/TW keeping the page),
Realm/faction (once realms exist), and **Items**: live item search results from a server fn
via TanStack Query, debounced with TanStack Pacer, shown as their own group with price + Wowhead icon.

## TanStack Devtools (dev only)

Keep the scaffold's unified `<TanStackDevtools>` (`@tanstack/react-devtools` + `@tanstack/devtools-vite`) and register
a panel plugin for every TanStack library in use: Router (already), Query (`@tanstack/react-query-devtools` panel),
Form, Pacer and Hotkeys where they ship devtools packages (check npm; skip any that don't exist). Render only in
development; must not ship in the production bundle (verify by grepping the build output).

## Analytics and privacy

- **Provider: Umami Cloud (EU)**, cookieless, so no cookie banner. Website id in committed `.env` as
  `VITE_UMAMI_WEBSITE_ID`. Script `https://cloud.umami.is/script.js` with `data-website-id`, loaded only in
  production builds, with `data-do-not-track="true"` and `data-domains` set to the production host (so dev and
  previews never send events). Umami entry's domain is `credit-sylvanas.app`.
- **Provider-agnostic abstraction**: app code never calls `window.umami`. A typed module
  `src/lib/analytics/` exposes `track(event, props)` with a closed union of event names + typed props, and
  `trackPageview()` driven by router navigation. Providers implement one small interface (`umami.ts`, plus a
  `noop.ts` used in dev/tests); swapping provider = one new file + one line. Unit-test the event typing and that
  the noop/umami adapters receive the right calls.
- Events to track (no personal data, no free-text search terms): `palette_open`, `palette_select` (group only),
  `region_switch`, `item_view` (itemId, region), `stats_range_change` (card, range), `heatmap_metric_change`,
  `table_sort` (column), `outbound_wowhead` (itemId), `error_page` (status).
- **No cookie banner** as long as nothing sets cookies or tracks: self-host all fonts (Fontsource packages for
  Newsreader / Atkinson Hyperlegible Next + Mono, and the Material Symbols font) instead of Google Fonts, so no
  visitor IP goes to Google. Wowhead's tooltip script is the only other third party; verify in review that it sets
  no cookies (check `document.cookie` + response headers). If it does, gate it behind a small, accessible,
  remembered opt-in ("Show Wowhead item tooltips") instead of a full cookie banner.
- About page gets a short privacy section listing exactly these third parties.

## Legal pages (Swiss law)

Non-commercial site (no paid features, no ads). The user wants both pages but **no personal names or addresses**.
- **`/impressum`**: operator shown as the project ("Credit Sylvanas, a non-commercial fan project"), contact
  only via `VITE_CONTACT_EMAIL` (committed `.env`; intended to be an alias, not a personal address). TSM credit,
  not-affiliated notes (TSM, Blizzard, Wowhead), trademark note (World of Warcraft is a trademark of Blizzard
  Entertainment), external-links liability note.
- **`/privacy`** (nDSG notice): controller = the project, contact via the same email; what is processed (Umami
  cookieless analytics in the EU, Cloudflare hosting/edge logs incl. IPs, Wowhead tooltip script, self-hosted
  fonts, no cookies), purpose, retention, rights.
- Never invent the email. While `VITE_CONTACT_EMAIL` is empty, dev/build log a warning and both pages say contact
  details are pending. Footer links to both on every page; static/prerendered, same header/footer.

## Mobile first (required)

- Design and build every page mobile first: base styles target ~360-390px wide, Tailwind breakpoints (`sm:`/`md:`/`lg:`)
  only add layout for larger screens. No horizontal page scroll at 320px; 16px side gutter.
- Tables: on small screens show a compact card/list layout or a deliberate horizontally scrollable region with a
  sticky first column and a visible scroll affordance, never a squeezed desktop table.
- Charts/heatmaps: readable at 360px (fewer ticks, stacked 2x2 stats grid becomes one column, heatmap cells scroll
  inside their own region with the weekday axis sticky). Tooltips work on tap; nothing hover-only.
- Touch targets >= 44x44px for nav, region switcher, range selects, pager, palette trigger. Header collapses to
  wordmark + search + menu sheet. Command palette is full-width on mobile.
- Review checks every route at 360px, 768px and 1280px (screenshots) before deploy.

## llms.txt (per https://llmtxt.info/best-practices/ and /llms-txt-format/, v2, read 2026-11-22)

- Serve `https://credit-sylvanas.app/llms.txt` as `text/plain; charset=utf-8` (a static file in `public/` or a
  route; must not come back as text/html). UTF-8, no front matter, no HTML, no nested lists, no tables/images.
- Structure: exactly one H1 `# Credit Sylvanas`; a blockquote summary that reads like a Wikipedia opener (what it
  is: WoW Forever auction house prices per region from TradeSkillMaster public data, non-commercial, not affiliated);
  a short preamble (prices in gold/silver/copper, daily updates, what marketValue/historical/soldPerDay mean, "Pricing
  data from TradeSkillMaster", no bulk download or API); H2 sections grouped by product surface, e.g. `## Prices`
  (Market per region, Items, Heatmaps, item page URL pattern), `## About` (About/data log, Privacy, Impressum),
  `## Optional` (sparingly). Items: `- [Title](https://credit-sylvanas.app/...): one plain sentence < 120 chars`.
  Absolute canonical https URLs only, 10-30 links, no staging/preview URLs. Date it in the body
  ("Last reviewed YYYY-MM-DD").
- No llms-full.txt (no defined ingestion need; and bulk data dumps would conflict with TSM terms). Do not list
  item pages individually; describe the URL pattern instead. Keep sitemap.xml for discovery.
- Declare it: `<link rel="describedby" type="text/plain" href="/llms.txt">` in the root head. robots.txt must not
  block it.
- Test: a vitest test parses the file (one H1 first line, absolute https links, link-line format, description
  length) and asserts every linked path exists in the route tree; smoke test after deploy:
  `curl -fsSI https://credit-sylvanas.app/llms.txt` shows text/plain and `curl -fsS .../llms.txt | head -1`.

## Cache invalidation after ingest

- After an ingest run that **imported** at least one new file (status `imported`), cached pages must stop being served.
- Primary mechanism (global, no token): **versioned edge-cache keys**. `edge-cache.ts` builds the Cache API key as
  `URL + ?v={dataVersion}` where `dataVersion` = latest `imports.id` with status `imported` (one indexed D1 read,
  memoised per isolate for ~60 s). A new import changes the version, so every colo misses and re-renders; old
  entries are never read again and expire via TTL. Skipped/failed imports don't change it.
- Secondary (optional): if the Worker secret `CF_PURGE_TOKEN` (Zone > Cache Purge only, user-created; never in
  `.env`) and var `CF_ZONE_ID` (in `.env`: 1470133806d42c3c2c019ffc63d13ad0, also a wrangler `vars` entry) are set; locally the token lives in gitignored `.env.local` as `CF_PURGE_TOKEN`, the scheduled handler calls
  `POST https://api.cloudflare.com/client/v4/zones/{CF_ZONE_ID}/purge_cache` with `{"purge_everything": true}` after a
  successful import; failures are logged, never fail the ingest. Without the secret this step is a no-op.
- Tests: version changes only on `imported`; cache key includes the version; purge called exactly once per
  successful run when configured and never otherwise (stub fetch).

## No dark mode (overrides DESIGN.md)

- Single light theme on oatmilk. Remove the `.dark` token block, the theme toggle, the pre-paint theme script,
  `suppressHydrationWarning` that only existed for it, the palette's Theme group, the `theme_change` analytics
  event, dark-only tokens (icon GRAD -25 etc.) and their contrast-test cases.
- Set `<meta name="color-scheme" content="light">` and `color-scheme: light` on `:root` so browsers don't auto-darken
  form controls/scrollbars. Do not add `prefers-color-scheme` styles.
