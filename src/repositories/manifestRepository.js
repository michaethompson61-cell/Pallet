import { db } from '../database/index.js';

// One row per distinct item, with its total quantity. Old databases stored one row per unit, and this still adds them up.
const GROUPED = `
  SELECT MIN(line_no) AS line_no, upc, description, condition, msrp_cents,
         SUM(quantity) AS qty, MAX(image_url) AS image_url
    FROM manifest_lines
   WHERE lot_id = ?
   GROUP BY upc, description, condition, msrp_cents
   ORDER BY MIN(line_no)`;

export function linesForLot(lotId, limit = -1) {
  return db.prepare(`${GROUPED} LIMIT ?`).all(lotId, limit);
}

export function distinctItemsForLot(lotId) {
  return db.prepare(`SELECT COUNT(*) AS n FROM (SELECT 1 FROM manifest_lines WHERE lot_id = ? GROUP BY upc, description, condition, msrp_cents)`).get(lotId).n;
}
