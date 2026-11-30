// Prints how SQLite runs the busiest queries. Run: node scripts/query-plans.mjs
// A "SCAN" on a large table means a missing index; "SEARCH ... USING INDEX" is what we want.
import { db } from '../src/database/index.js';

const lot = db.prepare('SELECT id, lot_number FROM lots LIMIT 1').get();
const queries = {
  'lot by number (lot page)': ['SELECT * FROM lots WHERE lot_number = ?', [lot?.lot_number ?? '1']],
  'manifest lines of a lot (lot page, breakdown)': ['SELECT upc, description, condition, msrp_cents, SUM(quantity) FROM manifest_lines WHERE lot_id = ? GROUP BY upc, description, condition, msrp_cents', [lot?.id ?? 1]],
  'order items of a lot (inventory counts)': ['SELECT COALESCE(SUM(quantity), 0) FROM order_items WHERE lot_id = ?', [lot?.id ?? 1]],
  'orders of a buyer (account page)': ['SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC', [1]],
  'orders by date (dashboard)': ["SELECT COUNT(*) FROM orders WHERE created_at >= datetime('now', '-7 days')", []],
  'lots on sale (catalog)': ['SELECT * FROM lots WHERE stock > 0 ORDER BY id DESC LIMIT 20', []],
  'lots in a category (catalog)': ['SELECT * FROM lots WHERE division_slug = ? ORDER BY id DESC LIMIT 20', ['tools-hardware']],
};

for (const [label, [sql, params]] of Object.entries(queries)) {
  const plan = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params).map((row) => row.detail).join(' | ');
  console.log(`${label}\n    ${plan}\n`);
}
