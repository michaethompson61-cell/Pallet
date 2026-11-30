import { db } from '../database/index.js';

const SORT_SQL = {
  featured: 'l.is_featured DESC, l.id ASC',
  // Pallets without a price (or without a retail value) always go last, whichever way the list is sorted.
  'price-asc': '(l.price_cents = 0) ASC, l.price_cents ASC',
  'price-desc': '(l.price_cents = 0) ASC, l.price_cents DESC',
  savings: '(l.price_cents = 0 OR l.msrp_cents <= l.price_cents) ASC, (1.0 - l.price_cents * 1.0 / MAX(l.msrp_cents, 1)) DESC',
  units: 'l.units DESC',
};

const escapeLike = (value) => value.replace(/[\\%_]/g, (character) => `\\${character}`);

// Builds a WHERE clause from known filters only. User input never reaches the SQL text, only the params array.
function buildWhere(filters) {
  // Pallets in a hidden category are not shown to customers anywhere (lists, home page, counts).
  const clauses = ['l.stock > 0', 'l.division_slug IN (SELECT slug FROM divisions WHERE visible = 1)'];
  const params = [];

  if (filters.divisions?.length) {
    clauses.push(`l.division_slug IN (${filters.divisions.map(() => '?').join(', ')})`);
    params.push(...filters.divisions);
  }

  if (filters.condition) {
    clauses.push('l.condition_group = ?');
    params.push(filters.condition);
  }

  if (filters.flash) {
    clauses.push('l.is_flash = 1');
  }

  if (filters.featured) {
    clauses.push('l.is_featured = 1');
  }

  if (filters.minPriceCents != null) {
    clauses.push('l.price_cents >= ?');
    params.push(filters.minPriceCents);
  }

  if (filters.maxPriceCents != null) {
    clauses.push('l.price_cents <= ?');
    params.push(filters.maxPriceCents);
  }

  if (filters.query) {
    const like = `%${escapeLike(filters.query)}%`;
    clauses.push(`(
      l.title LIKE ? ESCAPE '\\' OR l.short_title LIKE ? ESCAPE '\\' OR l.lot_number LIKE ? ESCAPE '\\'
      OR EXISTS (
        SELECT 1 FROM manifest_lines m
        WHERE m.lot_id = l.id AND (m.description LIKE ? ESCAPE '\\' OR m.upc LIKE ? ESCAPE '\\')
      )
    )`);
    params.push(like, like, like, like, like);
  }

  return { where: clauses.join(' AND '), params };
}

export function search(filters, { sort = 'featured', limit = 12, offset = 0 } = {}) {
  const { where, params } = buildWhere(filters);
  const orderBy = SORT_SQL[sort] ?? SORT_SQL.featured;

  return db
    .prepare(`SELECT l.*, (SELECT COUNT(*) FROM manifest_lines m WHERE m.lot_id = l.id) AS manifest_count FROM lots l WHERE ${where} ORDER BY ${orderBy}, l.id ASC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset);
}

export function count(filters) {
  const { where, params } = buildWhere(filters);
  return db.prepare(`SELECT COUNT(*) AS total FROM lots l WHERE ${where}`).get(...params).total;
}

export function countByDivision() {
  return db
    .prepare('SELECT division_slug, COUNT(*) AS total FROM lots WHERE stock > 0 AND division_slug IN (SELECT slug FROM divisions WHERE visible = 1) GROUP BY division_slug')
    .all();
}

export function findByLotNumber(lotNumber) {
  return db.prepare('SELECT l.*, (SELECT COUNT(*) FROM manifest_lines m WHERE m.lot_id = l.id) AS manifest_count FROM lots l WHERE l.lot_number = ?').get(lotNumber);
}

export function findById(id) {
  return db.prepare('SELECT * FROM lots WHERE id = ?').get(id);
}

export function findManyByLotNumbers(lotNumbers) {
  if (lotNumbers.length === 0) return [];
  const placeholders = lotNumbers.map(() => '?').join(', ');
  return db.prepare(`SELECT * FROM lots WHERE lot_number IN (${placeholders})`).all(...lotNumbers);
}

// Atomic: only succeeds while enough stock is left, so two buyers can never take the same pallet.
export function decreaseStock(lotId, quantity) {
  return db.prepare('UPDATE lots SET stock = stock - ? WHERE id = ? AND stock >= ?').run(quantity, lotId, quantity);
}
