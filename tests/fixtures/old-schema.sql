CREATE TABLE IF NOT EXISTS divisions (
  slug        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  blurb       TEXT NOT NULL,
  icon        TEXT NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS lots (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  lot_number       TEXT NOT NULL UNIQUE,
  kind             TEXT NOT NULL CHECK (kind IN ('pallet', 'truckload')),
  division_slug    TEXT NOT NULL REFERENCES divisions (slug),
  title            TEXT NOT NULL,
  short_title      TEXT NOT NULL,
  condition_label  TEXT NOT NULL,
  condition_tone   TEXT NOT NULL CHECK (condition_tone IN ('amber', 'green', 'blue')),
  condition_group  TEXT NOT NULL CHECK (condition_group IN ('overstock', 'returns', 'truckload')),
  units            INTEGER NOT NULL CHECK (units > 0),
  pallets          INTEGER NOT NULL DEFAULT 1 CHECK (pallets > 0),
  msrp_cents       INTEGER NOT NULL CHECK (msrp_cents > 0),
  price_cents      INTEGER NOT NULL CHECK (price_cents > 0),
  location_label   TEXT NOT NULL,
  ribbon           TEXT,
  is_flash         INTEGER NOT NULL DEFAULT 0,
  is_featured      INTEGER NOT NULL DEFAULT 0,
  stock            INTEGER NOT NULL DEFAULT 1 CHECK (stock >= 0),
  min_order        INTEGER NOT NULL DEFAULT 1 CHECK (min_order >= 1),
  image_url        TEXT NOT NULL,
  gallery_json     TEXT NOT NULL DEFAULT '[]',
  video_url        TEXT
);

CREATE INDEX IF NOT EXISTS idx_lots_division ON lots (division_slug);
CREATE INDEX IF NOT EXISTS idx_lots_flash ON lots (is_flash);

CREATE TABLE IF NOT EXISTS manifest_lines (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  lot_id      INTEGER NOT NULL REFERENCES lots (id) ON DELETE CASCADE,
  line_no     INTEGER NOT NULL,
  upc         TEXT NOT NULL,
  description TEXT NOT NULL,
  condition   TEXT NOT NULL,
  msrp_cents  INTEGER NOT NULL,
  UNIQUE (lot_id, line_no)
);

CREATE TABLE IF NOT EXISTS users (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  email          TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash  TEXT NOT NULL,
  full_name      TEXT NOT NULL,
  business_name  TEXT NOT NULL,
  phone          TEXT NOT NULL,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS orders (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  order_number     TEXT NOT NULL UNIQUE,
  user_id          INTEGER NOT NULL REFERENCES users (id),
  delivery_method  TEXT NOT NULL CHECK (delivery_method IN ('pickup', 'freight')),
  freight_zip      TEXT,
  freight_access   TEXT,
  freight_cents    INTEGER NOT NULL DEFAULT 0,
  subtotal_cents   INTEGER NOT NULL,
  total_cents      INTEGER NOT NULL,
  notes            TEXT NOT NULL DEFAULT '',
  status           TEXT NOT NULL DEFAULT 'reserved',
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_orders_user ON orders (user_id);

CREATE TABLE IF NOT EXISTS order_items (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id          INTEGER NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  lot_id            INTEGER NOT NULL REFERENCES lots (id),
  lot_number        TEXT NOT NULL,
  title             TEXT NOT NULL,
  unit_price_cents  INTEGER NOT NULL,
  quantity          INTEGER NOT NULL CHECK (quantity > 0)
);

CREATE TABLE IF NOT EXISTS subscribers (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  email       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  sid         TEXT PRIMARY KEY,
  data        TEXT NOT NULL,
  expires_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires_at);
