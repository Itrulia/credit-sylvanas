-- Migration number: 0003 	 Blizzard auction house listings (live per-house prices)

-- provenance: one row per house snapshot fetched (a 304 writes nothing). Never deleted.
CREATE TABLE ah_snapshots (
  id INTEGER PRIMARY KEY,
  region TEXT NOT NULL CHECK (region IN ('us','eu','kr','tw')),
  house_id INTEGER NOT NULL,
  last_modified TEXT,                                              -- Blizzard's header, sent back as If-Modified-Since
  snapshot_at INTEGER,                                             -- last_modified as unix s
  fetched_at INTEGER NOT NULL,                                     -- unix s
  listings INTEGER NOT NULL DEFAULT 0, items INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('imported','failed')), reason TEXT
) STRICT;
CREATE INDEX ah_snapshots_house ON ah_snapshots (region, house_id, id DESC);

-- latest summary per house and item; a row is only rewritten when it changes,
-- and an item that left the house keeps its row with quantity 0
CREATE TABLE ah_items (
  region TEXT NOT NULL, item_id INTEGER NOT NULL, house_id INTEGER NOT NULL,
  min_buyout INTEGER NOT NULL,                                     -- copper per unit, 0 = no buyout listing
  quantity INTEGER NOT NULL, listings INTEGER NOT NULL,
  changed_at INTEGER NOT NULL,                                     -- snapshot_at of the last change
  PRIMARY KEY (region, item_id, house_id)
) STRICT, WITHOUT ROWID;

-- the first snapshot of each UTC day per house and item (INSERT OR IGNORE)
CREATE TABLE ah_daily (
  region TEXT NOT NULL, item_id INTEGER NOT NULL, house_id INTEGER NOT NULL,
  day INTEGER NOT NULL,                                            -- floor(snapshot_at / 86400)
  min_buyout INTEGER NOT NULL, quantity INTEGER NOT NULL,
  PRIMARY KEY (region, item_id, house_id, day)
) STRICT, WITHOUT ROWID;
