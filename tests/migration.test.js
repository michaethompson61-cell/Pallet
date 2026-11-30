import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import Database from 'better-sqlite3';
import './helpers.js';

const { migrate } = await import('../src/database/migrate.js');

describe('upgrading an older database', () => {
  it('lets an ordered pallet be deleted, keeping every order intact, and is safe to run twice', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    db.exec(fs.readFileSync(path.join(import.meta.dirname, 'fixtures/old-schema.sql'), 'utf8'));

    db.prepare("INSERT INTO divisions (slug, name, blurb, icon) VALUES ('d', 'D', 'b', 'i')").run();
    db.prepare("INSERT INTO lots (lot_number, kind, division_slug, title, short_title, condition_label, condition_tone, condition_group, units, msrp_cents, price_cents, location_label, image_url) VALUES ('1', 'pallet', 'd', 't', 's', 'c', 'amber', 'overstock', 5, 1000, 500, 'l', '/x.jpg')").run();
    db.prepare("INSERT INTO users (email, password_hash, full_name, business_name, phone) VALUES ('a@b.co', 'h', 'n', 'b', '1234567')").run();
    db.prepare("INSERT INTO orders (order_number, user_id, delivery_method, subtotal_cents, total_cents) VALUES ('JM-000001', 1, 'freight', 500, 500)").run();
    db.prepare("INSERT INTO order_items (order_id, lot_id, lot_number, title, unit_price_cents, quantity) VALUES (1, 1, '1', 't', 500, 1)").run();

    assert.throws(() => db.prepare('DELETE FROM lots WHERE id = 1').run(), /FOREIGN KEY/, 'the old schema blocks deleting an ordered pallet');

    migrate(db);
    migrate(db); // running it again changes nothing

    assert.equal(db.pragma('foreign_key_list(order_items)').find((key) => key.table === 'lots').on_delete, 'SET NULL');
    assert.equal(db.pragma('foreign_keys', { simple: true }), 1, 'foreign keys are switched back on');
    assert.deepEqual(db.prepare('SELECT order_id, lot_id, lot_number, title, unit_price_cents, quantity FROM order_items').all(), [{ order_id: 1, lot_id: 1, lot_number: '1', title: 't', unit_price_cents: 500, quantity: 1 }]);

    db.prepare('DELETE FROM lots WHERE id = 1').run();
    assert.deepEqual(db.prepare('SELECT lot_id, lot_number, unit_price_cents FROM order_items').all(), [{ lot_id: null, lot_number: '1', unit_price_cents: 500 }]);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM orders').get().n, 1);
    db.prepare('DELETE FROM orders WHERE id = 1').run();
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM order_items').get().n, 0, 'deleting an order still removes its lines');
    assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name IN ('order_emails', 'settings', 'controller_audit')").all().length === 3);
  });
});
