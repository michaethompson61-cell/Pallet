CREATE TABLE IF NOT EXISTS divisions (
  slug        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  blurb       TEXT NOT NULL,
  icon        TEXT NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  visible     INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0, 1)),
  keywords    TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS lots (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  lot_number       TEXT NOT NULL UNIQUE,
  kind             TEXT NOT NULL CHECK (kind IN ('pallet', 'truckload')),
  division_slug    TEXT NOT NULL REFERENCES divisions (slug),
  -- Only the lot number and the photo are required. An empty text or a 0 means "not given yet" and is simply not shown.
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

CREATE INDEX IF NOT EXISTS idx_lots_division ON lots (division_slug);
CREATE INDEX IF NOT EXISTS idx_lots_flash ON lots (is_flash);

-- One row per distinct item on a pallet. quantity = how many units of that item are on it.
-- image_url is an optional photo of the item (taken from the import folder).
CREATE TABLE IF NOT EXISTS manifest_lines (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  lot_id      INTEGER NOT NULL REFERENCES lots (id) ON DELETE CASCADE,
  line_no     INTEGER NOT NULL,
  upc         TEXT NOT NULL,
  description TEXT NOT NULL,
  condition   TEXT NOT NULL,
  msrp_cents  INTEGER NOT NULL,
  quantity    INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  image_url   TEXT,
  UNIQUE (lot_id, line_no)
);
CREATE INDEX IF NOT EXISTS idx_manifest_lot ON manifest_lines (lot_id);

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
  lot_id            INTEGER REFERENCES lots (id) ON DELETE SET NULL,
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

-- One row per attempt to email an order (or a test message) to the wholesale desk. Shown in the Controller's Room.
-- It deliberately holds no buyer details, so deleting a buyer's account leaves nothing personal behind here.
CREATE TABLE IF NOT EXISTS order_emails (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  kind          TEXT NOT NULL CHECK (kind IN ('order', 'test')),
  trigger_name  TEXT NOT NULL,
  order_number  TEXT,
  to_address    TEXT NOT NULL,
  from_address  TEXT,
  status        TEXT NOT NULL CHECK (status IN ('sent', 'failed', 'skipped')),
  message_id    TEXT,
  error         TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_order_emails_order ON order_emails (order_number);

-- Settings changed in the Controller's Room (they override the built-in defaults and .env values).
CREATE TABLE IF NOT EXISTS settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Every action taken in the Controller's Room.
CREATE TABLE IF NOT EXISTS controller_audit (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  action      TEXT NOT NULL,
  detail      TEXT NOT NULL DEFAULT '',
  ip          TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Hot-path indexes: catalog pages, order history, the Controller's Room lists.
CREATE INDEX IF NOT EXISTS idx_order_items_lot ON order_items (lot_id);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items (order_id);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders (created_at);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders (status);
CREATE INDEX IF NOT EXISTS idx_lots_stock ON lots (stock);
CREATE INDEX IF NOT EXISTS idx_lots_on_sale ON lots (id) WHERE stock > 0;
CREATE INDEX IF NOT EXISTS idx_order_emails_status ON order_emails (kind, status);

-- Bulk imports waiting for review or being written. The plan is kept until the import is committed or discarded.
CREATE TABLE IF NOT EXISTS import_jobs (
  id            TEXT PRIMARY KEY,
  status        TEXT NOT NULL CHECK (status IN ('ready', 'committing', 'committed', 'failed', 'discarded')),
  file_name     TEXT NOT NULL,
  summary_json  TEXT NOT NULL,
  plan_json     TEXT,
  progress      INTEGER NOT NULL DEFAULT 0,
  total         INTEGER NOT NULL DEFAULT 0,
  message       TEXT,
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL
);

-- Named locks so that scheduled work runs once even if several server processes are started.
CREATE TABLE IF NOT EXISTS leases (
  name        TEXT PRIMARY KEY,
  owner       TEXT NOT NULL,
  expires_at  INTEGER NOT NULL
);

-- Wrong-password counts for the Controller's Room sign-in (shared by every server process).
CREATE TABLE IF NOT EXISTS login_failures (
  ip      TEXT PRIMARY KEY,
  count   INTEGER NOT NULL,
  since   INTEGER NOT NULL
);

-- Facebook posts turned into pallet drafts. A draft is reviewed in the Controller's Room, then published as a pallet.
CREATE TABLE IF NOT EXISTS intake_posts (
  id            TEXT PRIMARY KEY,
  source_url    TEXT NOT NULL,
  post_text     TEXT NOT NULL,
  values_json   TEXT NOT NULL,
  manifest_text TEXT NOT NULL DEFAULT '',
  images_json   TEXT NOT NULL,
  warnings_json TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('draft', 'published', 'discarded')),
  lot_number    TEXT,
  created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_intake_source ON intake_posts (source_url);
