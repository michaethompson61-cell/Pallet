import { db } from '../database/index.js';
import { itemKey } from '../utils/manifest.js';

const like = (value) => `%${value.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;

// ---------- Pallets ----------

export function listLots({ q, division, stock }, { limit, offset }) {
  const clauses = [];
  const params = [];

  if (q) {
    clauses.push("(l.lot_number LIKE ? ESCAPE '\\' OR l.title LIKE ? ESCAPE '\\' OR l.short_title LIKE ? ESCAPE '\\')");
    params.push(like(q), like(q), like(q));
  }
  if (division) { clauses.push('l.division_slug = ?'); params.push(division); }
  if (stock === 'in') clauses.push('l.stock > 0');
  if (stock === 'out') clauses.push('l.stock = 0');

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const rows = db
    .prepare(`
      SELECT l.*, d.name AS division_name,
             (SELECT COALESCE(SUM(i.quantity), 0) FROM order_items i WHERE i.lot_id = l.id) AS ordered
        FROM lots l LEFT JOIN divisions d ON d.slug = l.division_slug
        ${where} ORDER BY l.id DESC LIMIT ? OFFSET ?
    `)
    .all(...params, limit, offset);

  const { total } = db.prepare(`SELECT COUNT(*) AS total FROM lots l ${where}`).get(...params);
  return { rows, total };
}

export const lotCount = () => db.prepare('SELECT COUNT(*) AS n FROM lots').get().n;
export const getLot = (id) => db.prepare('SELECT * FROM lots WHERE id = ?').get(id);
export const lotByNumber = (lotNumber) => db.prepare('SELECT * FROM lots WHERE lot_number = ?').get(lotNumber) ?? null;
export const lotNumberTaken = (lotNumber, exceptId = 0) => Boolean(db.prepare('SELECT 1 FROM lots WHERE lot_number = ? AND id != ?').get(lotNumber, exceptId));
export const manifestFor = (lotId) =>
  db
    .prepare('SELECT upc, description, condition, msrp_cents, SUM(quantity) AS qty FROM manifest_lines WHERE lot_id = ? GROUP BY upc, description, condition, msrp_cents ORDER BY MIN(line_no)')
    .all(lotId);
export const orderCountForLot = (lotId) => db.prepare('SELECT COUNT(DISTINCT order_id) AS n FROM order_items WHERE lot_id = ?').get(lotId).n;
export const divisions = () => db.prepare('SELECT * FROM divisions ORDER BY sort_order, name').all();

const lotParams = (data, images) => ({
  lotNumber: data.lotNumber,
  kind: data.kind,
  division: data.division || 'unsorted',
  title: data.title,
  shortTitle: data.shortTitle,
  conditionLabel: data.conditionLabel,
  conditionTone: data.conditionTone,
  conditionGroup: data.conditionGroup,
  units: data.units,
  pallets: data.pallets,
  msrpCents: data.msrp,
  priceCents: data.price,
  location: data.location,
  ribbon: data.ribbon || null,
  flash: data.isFlash ? 1 : 0,
  featured: data.isFeatured ? 1 : 0,
  stock: data.stock,
  minOrder: data.minOrder,
  image: images[0],
  gallery: JSON.stringify(images),
  video: data.video || null,
});

// Replaces the item list. Item photos that were already there (from an import) are kept for the same item.
function replaceManifest(lotId, lines) {
  const photos = new Map(
    db
      .prepare('SELECT upc, description, condition, msrp_cents, MAX(image_url) AS image_url FROM manifest_lines WHERE lot_id = ? GROUP BY upc, description, condition, msrp_cents')
      .all(lotId)
      .map((row) => [itemKey(row), row.image_url]),
  );

  db.prepare('DELETE FROM manifest_lines WHERE lot_id = ?').run(lotId);
  const insert = db.prepare('INSERT INTO manifest_lines (lot_id, line_no, upc, description, condition, msrp_cents, quantity, image_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  lines.forEach((line, index) =>
    insert.run(lotId, index + 1, line.upc, line.description, line.condition, line.msrpCents, line.qty ?? 1, line.image ?? photos.get(itemKey(line)) ?? null),
  );
}

export const createLot = db.transaction((data, images, manifest) => {
  const result = db
    .prepare(`
      INSERT INTO lots (lot_number, kind, division_slug, title, short_title, condition_label, condition_tone, condition_group,
        units, pallets, msrp_cents, price_cents, location_label, ribbon, is_flash, is_featured, stock, min_order, image_url, gallery_json, video_url)
      VALUES (@lotNumber, @kind, @division, @title, @shortTitle, @conditionLabel, @conditionTone, @conditionGroup,
        @units, @pallets, @msrpCents, @priceCents, @location, @ribbon, @flash, @featured, @stock, @minOrder, @image, @gallery, @video)
    `)
    .run(lotParams(data, images));
  const id = Number(result.lastInsertRowid);
  replaceManifest(id, manifest);
  return id;
});

export const updateLot = db.transaction((id, data, images, manifest) => {
  db.prepare(`
    UPDATE lots SET lot_number = @lotNumber, kind = @kind, division_slug = @division, title = @title, short_title = @shortTitle,
      condition_label = @conditionLabel, condition_tone = @conditionTone, condition_group = @conditionGroup, units = @units, pallets = @pallets,
      msrp_cents = @msrpCents, price_cents = @priceCents, location_label = @location, ribbon = @ribbon, is_flash = @flash, is_featured = @featured,
      stock = @stock, min_order = @minOrder, image_url = @image, gallery_json = @gallery, video_url = @video
    WHERE id = @id
  `).run({ ...lotParams(data, images), id });
  replaceManifest(id, manifest);
});

// Past orders keep their own copy of the lot number, title and price, so they are not affected.
export const deleteLot = (id) => db.prepare('DELETE FROM lots WHERE id = ?').run(id);

// ---------- Orders ----------

const EMAIL_STATUS = `(SELECT e.status FROM order_emails e WHERE e.order_number = o.order_number AND e.kind = 'order' ORDER BY e.id DESC LIMIT 1)`;
const EMAIL_SENT = `EXISTS (SELECT 1 FROM order_emails e WHERE e.order_number = o.order_number AND e.kind = 'order' AND e.status = 'sent')`;

export function listOrders({ q, status }, { limit, offset }) {
  const clauses = [];
  const params = [];

  if (q) {
    clauses.push("(o.order_number LIKE ? ESCAPE '\\' OR u.full_name LIKE ? ESCAPE '\\' OR u.business_name LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\')");
    params.push(like(q), like(q), like(q), like(q));
  }
  if (status) { clauses.push('o.status = ?'); params.push(status); }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const rows = db
    .prepare(`
      SELECT o.*, u.full_name, u.business_name, u.email,
             (SELECT COALESCE(SUM(i.quantity), 0) FROM order_items i WHERE i.order_id = o.id) AS lots_ordered,
             ${EMAIL_STATUS} AS email_status, ${EMAIL_SENT} AS email_sent
        FROM orders o LEFT JOIN users u ON u.id = o.user_id
        ${where} ORDER BY o.id DESC LIMIT ? OFFSET ?
    `)
    .all(...params, limit, offset);

  const { total } = db.prepare(`SELECT COUNT(*) AS total FROM orders o LEFT JOIN users u ON u.id = o.user_id ${where}`).get(...params);
  return { rows, total };
}

export function getOrder(orderNumber) {
  const order = db
    .prepare(`
      SELECT o.*, u.full_name, u.business_name, u.email, u.phone, u.created_at AS user_since,
             ${EMAIL_STATUS} AS email_status, ${EMAIL_SENT} AS email_sent
        FROM orders o LEFT JOIN users u ON u.id = o.user_id WHERE o.order_number = ?
    `)
    .get(orderNumber);

  if (!order) return null;

  order.items = db
    .prepare(`
      SELECT i.*, l.image_url, l.lot_number AS current_lot_number, l.pallets
        FROM order_items i LEFT JOIN lots l ON l.id = i.lot_id WHERE i.order_id = ? ORDER BY i.id
    `)
    .all(order.id);
  return order;
}

export const setOrderStatus = (id, status) => db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, id);

// Puts the pallets of an order back on sale. Lots that were deleted meanwhile are skipped.
export const restockOrder = db.transaction((orderId) => {
  let restocked = 0;
  for (const item of db.prepare('SELECT lot_id, quantity FROM order_items WHERE order_id = ? AND lot_id IS NOT NULL').all(orderId)) {
    restocked += db.prepare('UPDATE lots SET stock = stock + ? WHERE id = ?').run(item.quantity, item.lot_id).changes ? item.quantity : 0;
  }
  return restocked;
});

export const deleteOrder = (id) => db.prepare('DELETE FROM orders WHERE id = ?').run(id);

// ---------- Users ----------

export function listUsers({ q }, { limit, offset }) {
  const params = [];
  let where = '';

  if (q) {
    where = "WHERE (u.full_name LIKE ? ESCAPE '\\' OR u.business_name LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\')";
    params.push(like(q), like(q), like(q));
  }

  const rows = db
    .prepare(`
      SELECT u.id, u.email, u.full_name, u.business_name, u.phone, u.created_at,
             (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) AS orders
        FROM users u ${where} ORDER BY u.id DESC LIMIT ? OFFSET ?
    `)
    .all(...params, limit, offset);

  const { total } = db.prepare(`SELECT COUNT(*) AS total FROM users u ${where}`).get(...params);
  return { rows, total };
}

export const getUser = (id) => db.prepare('SELECT id, email, full_name, business_name, phone, created_at FROM users WHERE id = ?').get(id);
export const ordersOfUser = (id) => db.prepare('SELECT order_number, status, total_cents, created_at FROM orders WHERE user_id = ? ORDER BY id DESC').all(id);
export const isDeletedUser = (user) => user.email.endsWith('@deleted.invalid');

// ---------- Subscribers ----------

export const listSubscribers = ({ limit, offset }) => ({
  rows: db.prepare('SELECT * FROM subscribers ORDER BY id DESC LIMIT ? OFFSET ?').all(limit, offset),
  total: db.prepare('SELECT COUNT(*) AS n FROM subscribers').get().n,
});
export const allSubscribers = () => db.prepare('SELECT email, created_at FROM subscribers ORDER BY id').all();
export const deleteSubscriber = (id) => db.prepare('DELETE FROM subscribers WHERE id = ?').run(id);

// ---------- Dashboard ----------

export function dashboard() {
  const one = (sql) => db.prepare(sql).get();

  return {
    lots: one('SELECT COUNT(*) AS total, COALESCE(SUM(stock > 0), 0) AS inStock, COALESCE(SUM(stock = 0), 0) AS soldOut FROM lots'),
    orders: one("SELECT COUNT(*) AS total, COALESCE(SUM(created_at >= datetime('now', '-7 days')), 0) AS lastWeek, COALESCE(SUM(CASE WHEN status != 'cancelled' THEN total_cents END), 0) AS revenueCents, COALESCE(SUM(status = 'reserved'), 0) AS open FROM orders"),
    users: one("SELECT COUNT(*) AS total, COALESCE(SUM(email LIKE '%@deleted.invalid'), 0) AS deleted FROM users"),
    subscribers: one('SELECT COUNT(*) AS total FROM subscribers'),
  };
}

export const recentOrders = (limit = 6) =>
  db.prepare('SELECT o.order_number, o.total_cents, o.status, o.created_at, u.full_name, u.business_name FROM orders o LEFT JOIN users u ON u.id = o.user_id ORDER BY o.id DESC LIMIT ?').all(limit);
