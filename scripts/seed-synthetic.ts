// pnpm db:synth: dev-only fake history. For each region with a stored day D it
// writes region days D-89 ... D-1 with INSERT OR IGNORE, so real rows always win.
// For the most sold items it also fakes every auction house: a TSM ruleset scan
// a day (D-89 ... D, skipping days the house already has a scan) and Blizzard
// ah_daily, ah_items and one ah_snapshots row per house.
// Writes nothing to R2. There is deliberately no remote path.
import { AUCTION_HOUSES } from '../src/config/auction-houses.ts'
import { guardOrExit } from './guard.ts'
import { houseDays, walkBack } from './synthetic.ts'
import type { RealRow } from './synthetic.ts'

guardOrExit()

const { getPlatformProxy } = await import('wrangler')

const CHUNK = 1_000
// items per house: enough for every page, small enough for a quick local run
const HOUSE_SAMPLE = 500
const proxy = await getPlatformProxy<Env>({ remoteBindings: false })
const db = proxy.env.DB

try {
  const latest = await db
    .prepare(
      `SELECT region, max(day) AS day FROM region_snapshots WHERE region IN ('us', 'eu', 'kr', 'tw') GROUP BY region`,
    )
    .all<{ region: string; day: number }>()
  for (const { region, day } of latest.results) {
    const real = await db
      .prepare(
        `SELECT item_id AS itemId, market_value AS mv, historical AS hist, avg_sale_price AS asp,
                sale_rate AS saleRate, sold_per_day AS spd, updated_at
         FROM region_snapshots WHERE region = ?1 AND day = ?2`,
      )
      .bind(region, day)
      .all<RealRow & { updated_at: number }>()
    const rows = real.results
    const timeOfDay = (rows[0]?.updated_at ?? day * 86_400) - day * 86_400
    const walks = rows.map((r) => walkBack(region, r, day))
    for (let k = 1; k <= 89; k++) {
      const d = day - k
      const updatedAt = d * 86_400 + timeOfDay
      const statements = [
        db
          .prepare(
            `INSERT INTO imports (region, kind, source_url, updated_at, fetched_at, rows, status, reason)
             SELECT ?1, 'region', ?2, ?3, ?3, ?4, 'imported', 'synthetic (dev only)'
             WHERE NOT EXISTS (SELECT 1 FROM imports WHERE region = ?1 AND kind = 'region'
                               AND status = 'imported' AND updated_at / 86400 = ?5)`,
          )
          .bind(
            region,
            `synthetic://forever/${region}/region/items.csv`,
            updatedAt,
            rows.length,
            d,
          ),
      ]
      for (let i = 0; i < walks.length; i += CHUNK) {
        const json = JSON.stringify(
          walks.slice(i, i + CHUNK).map((w) => {
            const r = w[k - 1]
            return [r.itemId, r.mv, r.hist, r.asp, r.saleRate, r.spd]
          }),
        )
        statements.push(
          db
            .prepare(
              `INSERT OR IGNORE INTO region_snapshots
                 (region, day, item_id, market_value, historical, avg_sale_price, sale_rate, sold_per_day, updated_at, import_id)
               SELECT ?1, ?2, json_extract(j.value, '$[0]'), json_extract(j.value, '$[1]'), json_extract(j.value, '$[2]'),
                      json_extract(j.value, '$[3]'), json_extract(j.value, '$[4]'), json_extract(j.value, '$[5]'), ?3,
                      (SELECT max(id) FROM imports WHERE region = ?1 AND updated_at / 86400 = ?2)
               FROM json_each(?4) AS j`,
            )
            .bind(region, d, updatedAt, json),
        )
      }
      await db.batch(statements)
    }
    console.log(
      `${region}: synthetic days ${day - 89} to ${day - 1} from ${rows.length} items`,
    )
    await synthHouses(region, day, timeOfDay, rows)
  }
} finally {
  await proxy.dispose()
}

async function synthHouses(
  region: string,
  day: number,
  timeOfDay: number,
  rows: RealRow[],
) {
  const sample = rows
    .filter((r) => r.mv > 0)
    .sort((a, b) => b.spd - a.spd)
    .slice(0, HOUSE_SAMPLE)
  const scanned = await db
    .prepare(
      `SELECT DISTINCT realm || ':' || (updated_at / 86400) AS k FROM imports
       WHERE region = ?1 AND kind = 'realm' AND status = 'imported'`,
    )
    .bind(region)
    .all<{ k: string }>()
  const has = new Set(scanned.results.map((r) => r.k))
  const at = day * 86_400 + timeOfDay
  for (const house of AUCTION_HOUSES) {
    const key = `${house.realm}-${house.faction}`
    const series = sample.map((r) => houseDays(region, key, r, day))
    const statements = [
      db
        .prepare(
          `INSERT INTO ah_snapshots (region, house_id, snapshot_at, fetched_at, listings, items, status, reason)
           SELECT ?1, ?2, ?3, ?3, ?4, ?4, 'imported', 'synthetic (dev only)'
           WHERE NOT EXISTS (SELECT 1 FROM ah_snapshots WHERE region = ?1 AND house_id = ?2)`,
        )
        .bind(region, house.id, at, sample.length),
    ]
    for (let k = 0; k < 90; k++) {
      const d = day - 89 + k
      const updatedAt = d * 86_400 + timeOfDay
      for (let i = 0; i < series.length; i += CHUNK) {
        // Blizzard skips items under 1s, so does ingest
        const live = JSON.stringify(
          series
            .slice(i, i + CHUNK)
            .map((s, j) => [
              sample[i + j].itemId,
              s[k].minBuyout,
              s[k].quantity,
            ])
            .filter(([, min]) => min >= 100),
        )
        statements.push(
          db
            .prepare(
              `INSERT OR IGNORE INTO ah_daily (region, item_id, house_id, day, min_buyout, quantity)
               SELECT ?1, json_extract(j.value, '$[0]'), ?2, ?3, json_extract(j.value, '$[1]'), json_extract(j.value, '$[2]')
               FROM json_each(?4) AS j`,
            )
            .bind(region, house.id, d, live),
        )
        if (d === day) {
          statements.push(
            db
              .prepare(
                `INSERT OR IGNORE INTO ah_items (region, item_id, house_id, min_buyout, quantity, listings, changed_at)
                 SELECT ?1, json_extract(j.value, '$[0]'), ?2, json_extract(j.value, '$[1]'), json_extract(j.value, '$[2]'),
                        max(1, json_extract(j.value, '$[2]') / 5), ?3
                 FROM json_each(?4) AS j`,
              )
              .bind(region, house.id, at, live),
          )
        }
      }
      if (has.has(`${key}:${d}`)) {
        continue
      }
      statements.push(
        db
          .prepare(
            `INSERT INTO imports (region, kind, realm, source_url, updated_at, fetched_at, rows, status, reason)
             VALUES (?1, 'realm', ?2, ?3, ?4, ?4, ?5, 'imported', 'synthetic (dev only)')`,
          )
          .bind(
            region,
            key,
            `synthetic://forever/${region}/realm/${key}/items.csv`,
            updatedAt,
            sample.length,
          ),
      )
      for (let i = 0; i < series.length; i += CHUNK) {
        const json = JSON.stringify(
          series.slice(i, i + CHUNK).map((s, j) => {
            const h = s[k]
            return [sample[i + j].itemId, h.mv, h.minBuyout, h.recent, h.hist]
          }),
        )
        statements.push(
          db
            .prepare(
              `INSERT OR IGNORE INTO realm_snapshots
                 (region, realm, faction, item_id, updated_at, day, market_value, min_buyout, recent, historical, import_id)
               SELECT ?1, ?2, ?3, json_extract(j.value, '$[0]'), ?4, ?5, json_extract(j.value, '$[1]'),
                      json_extract(j.value, '$[2]'), json_extract(j.value, '$[3]'), json_extract(j.value, '$[4]'),
                      (SELECT max(id) FROM imports WHERE region = ?1 AND kind = 'realm' AND realm = ?6 AND updated_at = ?4)
               FROM json_each(?7) AS j`,
            )
            .bind(region, house.realm, house.faction, updatedAt, d, key, json),
        )
      }
    }
    await db.batch(statements)
  }
  console.log(
    `${region}: synthetic house days ${day - 89} to ${day} for ${sample.length} items in ${AUCTION_HOUSES.length} houses`,
  )
}
