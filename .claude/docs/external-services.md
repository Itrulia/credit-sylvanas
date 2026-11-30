# External services

## TSM public data

This is the only data source. The base URL is
`https://public-data.tradeskillmaster.com`: static CSVs on Cloudflare R2, with
no auth and no index or listing. The game type is `forever` and its regions
are `us`, `eu`, `kr` and `tw`. Forever has no pets or commodities files.

| File                                                                         | Updates         | Columns                                                                         |
| ---------------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------- |
| `forever/{region}/region/items.csv`                                          | daily           | `itemId,name,marketValue,historical,avgSalePrice,saleRate,soldPerDay,updatedAt` |
| `forever/{region}/realm/{realm}-{faction}/items.csv` (`alliance` or `horde`) | every few hours | `itemId,name,marketValue,minBuyout,recent,historical,updatedAt`                 |

- Prices are integer copper (1g = 100s = 10 000c).
- `updatedAt` is the same on every row of a file and equals the upstream scan
  time. Use it as the change key, but don't assume it is a plausible date: the
  realm fixture carries `1970-03-03T08:58:00Z`.
- Forever has one auction house per ruleset and faction, and TSM names its
  realm files after the ruleset: `pvp`, `normal`, `roleplay` and
  `roleplay-pvp`, each with `-alliance` and `-horde`, in EU and NA (found on
  2026-11-30 with HEAD requests). They are the entries of
  `src/config/realms.ts`. They refresh about every 3 hours; `REALM_CRON`
  fetches each refresh once, archives it in R2 and writes D1 rows only for
  the first scan of each UTC day.

### Terms (must follow)

1. Credit "Pricing data from TradeSkillMaster" (linking
   https://tradeskillmaster.com) wherever data is shown.
2. No bulk republishing: no CSV/JSON export, no bulk public API, no public
   access to the R2 archive. Showing prices in the product is fine.
3. No TSM logo or branding, and a "not affiliated" note.
4. Each file at most once per update: only the Worker's ingest fetches,
   with `If-None-Match`/ETag, and skips storing an unchanged `updatedAt`.
   It runs from the cron or from the token-protected `POST /__ingest`
   (`pnpm ingest:prod`), which calls the same job. Page and server fn
   handlers and local dev never fetch TSM.
5. The format may change: validate the CSV header, fail loudly, keep the
   last good data.
6. Never fetch tradeskillmaster.com pages (they ban automated access).

## Blizzard World of Warcraft API

The second source: live listings per auction house, next to TSM's daily
region prices (TSM stays the source of market value, sales and history; the
API has listings only). Client credentials in the `BLIZZARD_CLIENT_ID` and
`BLIZZARD_CLIENT_SECRET` secrets (`.env.local` locally), OAuth at
`https://oauth.battle.net/token`. Only the queue consumer calls it.

- Namespace `dynamic-forever-{region}`. Auctions hang off rulesets, not
  connected realms: `/data/wow/ruleset/{id}/auctions/index`,
  `/auctions/{house}` (item listings, `buyout` per stack) and
  `/auctions/{house}/commodities` (`unit_price`). All four rulesets (1 PvP,
  2 Normal, 3 Roleplay, 15 Roleplay PvP) list the same 15 houses with the
  same data, so only ruleset 1 is polled. Realm and connected-realm indexes
  answer 404.
- The houses form five sets of Alliance, Horde and Blackwater, one set per
  ruleset (ids in `src/config/auction-houses.ts`, the same in EU and NA).
  Each set was matched to its TSM ruleset file by comparing lowest buyouts:
  PvP 110/113, Normal 111/114, Roleplay 119/120, Roleplay PvP 123/124. Set 3
  (112/115) had no listings on 2026-11-30 and is left out, as is Blackwater.
- Big houses are about 24 MB of JSON (234k listings) plus 13 MB of
  commodities. Snapshots change about hourly; `If-Modified-Since` with the
  stored `Last-Modified` answers 304. An empty house answers without an
  `auctions` key.
- Terms: credit Blizzard where its data is shown, no paid features on top of
  API data, one API client (never more to dodge rate limits). Public docs
  for Forever are thin: the Classic
  [Game Data APIs](https://community.developer.battle.net/documentation/world-of-warcraft-classic/game-data-apis)
  page plus what was verified live.

## Wowhead

Wowhead Forever tooltips, client-side only and as progressive enhancement:
`window.whTooltips = {colorLinks: false, iconizeLinks: true, renameLinks: false, iconSize: 'small'}`
plus `https://wow.zamimg.com/js/tooltips.js`. Links are
`<a href="https://www.wowhead.com/forever/item={id}" data-wowhead="item={id}&domain=forever">`.
Item links get `data-wowhead` from the `tagForWowhead` ref (`src/lib/wowhead.ts`)
after React mounts them, never in server HTML (see gotchas), and the ref queues
one rescan per frame. After client navigation call `WH.Tooltips.refreshLinks()`
behind a guard (it is undocumented). Layout and names never depend on the script.
The script prepends `span.iconsmall > ins + del` to each link: `ins` is the
icon picture, `del` Wowhead's thick frame. `src/styles.css` hides the `del`
and draws a 1px edge with unlayered `a[data-wowhead] .iconsmall` rules
(Tailwind layers lose to Wowhead's unlayered CSS). That markup comes from
reading `tooltips.js` on 2026-11-22 and is undocumented, so recheck it if the
frame comes back. So names don't shift when the icon lands, an unlayered
`::before` box of the same size holds its place from first paint on
`a[data-wowhead]` and on `a[data-item-link]` (item links, untagged until
hydration). It hides once the link has `.iconsmall`, and on every link while
`<html data-wowhead="off">` is set, which `components/wowhead-tooltips.tsx` does
on pages that don't load the script, on `onerror`, and when `window.WH` is still
missing 10 s after insertion. Links with `data-wh-icon-added` or
`data-wh-icon-size` get no box. Never scrape
or fetch Wowhead server-side; it answers bots with 403.
