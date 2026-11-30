import { db } from '../database/index.js';

export function insertOrder(order) {
  const result = db
    .prepare(`
      INSERT INTO orders (order_number, user_id, delivery_method, freight_zip, freight_access, freight_cents, subtotal_cents, total_cents, notes)
      VALUES (@orderNumber, @userId, @deliveryMethod, @freightZip, @freightAccess, @freightCents, @subtotalCents, @totalCents, @notes)
    `)
    .run(order);
  return Number(result.lastInsertRowid);
}

export function setOrderNumber(orderId, orderNumber) {
  db.prepare('UPDATE orders SET order_number = ? WHERE id = ?').run(orderNumber, orderId);
}

export function insertItem(item) {
  db.prepare(`
    INSERT INTO order_items (order_id, lot_id, lot_number, title, unit_price_cents, quantity)
    VALUES (@orderId, @lotId, @lotNumber, @title, @unitPriceCents, @quantity)
  `).run(item);
}

// Always scoped by user_id so one buyer can never read another buyer's invoice.
export function findForUser(userId, orderNumber) {
  return db.prepare('SELECT * FROM orders WHERE user_id = ? AND order_number = ?').get(userId, orderNumber);
}

export function itemsForOrder(orderId) {
  return db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id').all(orderId);
}

export function countForUser(userId) {
  return db.prepare('SELECT COUNT(*) AS n FROM orders WHERE user_id = ?').get(userId).n;
}

export function listForUser(userId, limit = 10) {
  return db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT ?').all(userId, limit);
}

export function findByNumber(orderNumber) {
  return db.prepare('SELECT * FROM orders WHERE order_number = ?').get(orderNumber);
}
