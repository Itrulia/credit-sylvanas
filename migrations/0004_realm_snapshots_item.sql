-- Migration number: 0004 	 item index for per-house reads

-- The item page reads one item across every house of a region (and the same
-- house in the other regions). The primary key leads with the house, so
-- without this index each read walks every house block of the item.
CREATE INDEX realm_snapshots_item ON realm_snapshots (item_id, region, realm, faction, day);
