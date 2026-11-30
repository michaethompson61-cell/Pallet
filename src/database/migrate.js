import fs from 'node:fs';
import path from 'node:path';

const schemaPath = path.join(import.meta.dirname, 'schema.sql');

// Older databases made order_items.lot_id mandatory, which stops a pallet that was ever ordered from being deleted.
// Order lines keep their own lot number, title and price, so the link can safely become optional (set to NULL on delete).
function relaxOrderItemLotKey(db) {
  const key = db.pragma('foreign_key_list(order_items)').find((entry) => entry.table === 'lots');

  if (!key || key.on_delete === 'SET NULL') {
    return;
  }

  db.pragma('foreign_keys = OFF');

  try {
    db.transaction(() => {
      db.exec(`
        CREATE TABLE order_items_new (
          id                INTEGER PRIMARY KEY AUTOINCREMENT,
          order_id          INTEGER NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
          lot_id            INTEGER REFERENCES lots (id) ON DELETE SET NULL,
          lot_number        TEXT NOT NULL,
          title             TEXT NOT NULL,
          unit_price_cents  INTEGER NOT NULL,
          quantity          INTEGER NOT NULL CHECK (quantity > 0)
        );
        INSERT INTO order_items_new (id, order_id, lot_id, lot_number, title, unit_price_cents, quantity)
          SELECT id, order_id, lot_id, lot_number, title, unit_price_cents, quantity FROM order_items;
        DROP TABLE order_items;
        ALTER TABLE order_items_new RENAME TO order_items;
      `);

      if (db.pragma('foreign_key_check').length > 0) {
        throw new Error('Database check failed after updating order_items; nothing was changed.');
      }
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}

// Adds columns that were introduced after a database was first created (CREATE TABLE IF NOT EXISTS never changes an existing table).
function addColumnIfMissing(db, table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);

  if (!columns.includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

// Older databases insisted on a title, units, MSRP, price and so on for every pallet. SQLite cannot loosen a CHECK rule in place,
// so the table is rebuilt (the standard way), keeping every row and its id. Orders and item lists keep pointing at the same pallets.
function relaxLotsTable(db) {
  const { sql } = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'lots'").get();

  if (!sql.includes('units > 0')) {
    return false;
  }

  db.pragma('foreign_keys = OFF');

  try {
    db.transaction(() => {
      db.exec(`
        CREATE TABLE lots_new (
          id               INTEGER PRIMARY KEY AUTOINCREMENT,
          lot_number       TEXT NOT NULL UNIQUE,
          kind             TEXT NOT NULL CHECK (kind IN ('pallet', 'truckload')),
          division_slug    TEXT NOT NULL REFERENCES divisions (slug),
          title            TEXT NOT NULL DEFAULT '',
          short_title      TEXT NOT NULL DEFAULT '',
          condition_label  TEXT NOT NULL DEFAULT '',
          condition_tone   TEXT NOT NULL DEFAULT 'amber' CHECK (condition_tone IN ('amber', 'green', 'blue')),
          condition_group  TEXT NOT NULL DEFAULT '' CHECK (condition_group IN ('overstock', 'returns', 'truckload', '')),
          units            INTEGER NOT NULL DEFAULT 0 CHECK (units >= 0),
          pallets          INTEGER NOT NULL DEFAULT 1 CHECK (pallets > 0),
          msrp_cents       INTEGER NOT NULL DEFAULT 0 CHECK (msrp_cents >= 0),
          price_cents      INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
          location_label   TEXT NOT NULL DEFAULT '',
          ribbon           TEXT,
          is_flash         INTEGER NOT NULL DEFAULT 0,
          is_featured      INTEGER NOT NULL DEFAULT 0,
          stock            INTEGER NOT NULL DEFAULT 1 CHECK (stock >= 0),
          min_order        INTEGER NOT NULL DEFAULT 1 CHECK (min_order >= 1),
          image_url        TEXT NOT NULL,
          gallery_json     TEXT NOT NULL DEFAULT '[]',
          video_url        TEXT
        );
        INSERT INTO lots_new (id, lot_number, kind, division_slug, title, short_title, condition_label, condition_tone, condition_group, units, pallets,
                              msrp_cents, price_cents, location_label, ribbon, is_flash, is_featured, stock, min_order, image_url, gallery_json, video_url)
          SELECT id, lot_number, kind, division_slug, title, short_title, condition_label, condition_tone, condition_group, units, pallets,
                 msrp_cents, price_cents, location_label, ribbon, is_flash, is_featured, stock, min_order, image_url, gallery_json, video_url FROM lots;
        DROP TABLE lots;
        ALTER TABLE lots_new RENAME TO lots;
      `);

      if (db.pragma('foreign_key_check').length > 0) {
        throw new Error('Database check failed after updating the pallets table; nothing was changed.');
      }
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }

  return true;
}

export function migrate(db) {
  db.exec(fs.readFileSync(schemaPath, 'utf8'));
  relaxOrderItemLotKey(db);

  if (relaxLotsTable(db)) {
    db.exec(fs.readFileSync(schemaPath, 'utf8')); // the rebuild removed the pallet indexes; this creates them again
  }

  addColumnIfMissing(db, 'manifest_lines', 'quantity', 'INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0)');
  addColumnIfMissing(db, 'manifest_lines', 'image_url', 'TEXT');
  addColumnIfMissing(db, 'divisions', 'visible', 'INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0, 1))');
  addColumnIfMissing(db, 'divisions', 'keywords', "TEXT NOT NULL DEFAULT ''");
}
