# How Credit Sylvanas works

This describes what the site does and the processes behind it, in plain
terms. It is not a technical reference: the code and `.claude/docs/` cover
that. Update it whenever one of these processes changes.

## What the site is

A free, public price site for the World of Warcraft Forever auction houses
in the EU and NA regions. Visitors don't log in. They look up what an item
sells for, how its price moved over the last 90 days, and how it compares
between regions and auction houses. KR and TW are shown as not yet
available.

Every price page belongs to one auction house, so its address names the
region, the ruleset and the faction: `/eu/pvp/alliance` is the market,
with `/items`, `/items/{id}` and `/heatmap` below it. `/` and `/eu` (or
`/us`) let the visitor pick a house. The browser remembers the last pick in
local storage and goes straight there on the next visit; the server never
sees it, so every visitor gets the same page from the cache. Old addresses
without a house, like `/eu/items`, redirect permanently to the house named
in their `?realm=&faction=` or to the picker, which then opens the page the
link meant. Until the per-house data lands, most numbers on a house page
still cover the whole region.

## Where the prices come from

There are two sources, and each answers a different question.

**TradeSkillMaster (TSM)** publishes one price file per region each day. It
gives an item's market value, its 60-day average, its average sale price and
how many sell per day. All of the site's history, charts, heatmaps and
market pages are built from these files. TSM's terms shape the site: we
credit TSM wherever its prices appear, say we aren't affiliated, never offer
a download or bulk export of the data, and fetch each file only once per
update.

**Blizzard's World of Warcraft API** shows the listings that are on each
auction house right now. From it we take, for every item, the cheapest
buyout per unit, how many are listed, and in how many listings. It has no
sales data, so it never replaces TSM; it adds the live view per auction
house. Blizzard is credited where these listings appear.

## How often things update

- **TSM region files:** checked every hour at minute 50. TSM publishes EU
  and NA at different times of day, so a new file is picked up within an
  hour. When nothing changed, nothing is downloaded.
- **TSM ruleset files:** fetched every 3 hours, as often as TSM refreshes
  them. Every file is archived; the price history keeps the first one of
  each day, because storing every refresh would outgrow the database plan.
- **Auction houses:** checked every 5 minutes. Blizzard refreshes each house
  about once an hour, so a new snapshot shows up on the site within a few
  minutes of Blizzard publishing it.
- **Pages:** cached for speed. A new TSM file, a new auction house snapshot
  or a new release of the site makes every cached page refresh.

## Auction houses and realms

Forever has one auction house per ruleset and faction: PvP, Normal,
Roleplay and Roleplay PvP, each with an Alliance and a Horde house, in EU
and NA. These rulesets are what the site calls realms.

Neither source says so directly. Blizzard's API lists 15 numbered houses per
region in five sets (Alliance, Horde and a neutral Blackwater house) without
names, and TSM publishes one file per ruleset and faction. We matched each
set to its ruleset by comparing their lowest prices (November 2026).

- PvP and Normal are the big markets, Roleplay and Roleplay PvP much
  smaller.
- The fifth set was empty when we started, possibly a ruleset that hasn't
  opened yet. It gets added once it has listings.
- Blackwater houses are left out.

Each item page belongs to one house. It leads with that house's TSM market
value, then the live lowest buyout and quantity from Blizzard. When only one
of the two sources has the item, the page shows what there is and says what
is missing. Its charts cover the same house: market value, 60-day average,
lowest buyout and quantity per day, the same house in the other region, and a
weekday heatmap. History per house starts on 30 November 2026 (Blizzard) and
1 December 2026 (TSM), so the charts say when their history starts until it
fills in.

Sales (sold per day, sale rate, average sale price) only exist in TSM's
region file. The item page keeps them in their own block and heatmap and
labels them as covering every house of the region.

A table at the bottom lists every house of the region, marks the current
one and links each to its own item page. If the item isn't on this house but
is on another one in the region, or on the same house in the other region,
the page says so and links them. A 404 is only for an item none of those
have. Blizzard listings under 1s are not stored, so when TSM prices an item
under 1s the page says it is not tracked instead of claiming no listings.

## What is kept

- Every TSM price file is archived privately and kept forever. Its prices
  are stored per item per day, and nothing is ever deleted. Pages show at
  most the last 90 days.
- For auction houses we keep the latest listing summary per house and item,
  plus one snapshot per item per day as history.
- To keep storage within the plan, items whose cheapest listing is under
  1s aren't tracked per house. A house's row is only rewritten when the
  cheapest price changes, or the quantity moves by a quarter or more or
  sells out.
- A public data log on the About page lists each TSM import (time, file,
  rows). It never exposes the data itself.

## When something goes wrong

- If a file or auction house can't be fetched, or its format looks wrong,
  the attempt is logged and the site keeps showing the last good data. The
  next scheduled check tries again.
- If TSM's file format changes, the import fails loudly instead of storing
  bad prices.
- An item page says so when an item dropped out of the house's latest TSM scan.

## Visitors and privacy

- No accounts and no cookies. Recently viewed items and favourites live only
  in the visitor's own browser.
- Privacy-friendly page statistics (Umami) count visits without tracking
  people.
- Item icons and tooltips come from Wowhead's script, loaded on price pages
  only.
- The legal pages (Impressum, Privacy) are kept in step with every third
  party the site uses.

## Releasing changes

Every change is tested before release, and releases go out from the main
branch only. Database changes are applied before the new version goes live,
so the site never runs against a database it doesn't understand.
