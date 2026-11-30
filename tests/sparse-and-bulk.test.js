import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import yazl from 'yazl';
import { Client, db, registerUser, startServer } from './helpers.js';

const BASE = `/${process.env.CONTROLLER_PATH}`;
const JPEG = fs.readFileSync(path.join(import.meta.dirname, 'fixtures/photo-a.jpg'));
let server; let baseUrl; let owner;

before(async () => {
  ({ server, baseUrl } = await startServer());
  owner = new Client(baseUrl);
  await owner.page(`${BASE}/login`);
  await owner.form(`${BASE}/login`, { password: process.env.CONTROLLER_PASSWORD });
  await owner.page(BASE);
});
after(() => server.close());

const makeZip = (files) => new Promise((resolve) => {
  const zip = new yazl.ZipFile();
  for (const [name, content] of Object.entries(files)) zip.addBuffer(Buffer.isBuffer(content) ? content : Buffer.from(content), name);
  const chunks = []; zip.outputStream.on('data', (c) => chunks.push(c)); zip.outputStream.on('end', () => resolve(Buffer.concat(chunks))); zip.end();
});
const upload = (zipBuffer, extra = {}) => {
  const form = new FormData();
  form.append('_csrf', owner.csrfToken);
  for (const [k, v] of Object.entries(extra)) form.append(k, v);
  form.append('bundle', new Blob([zipBuffer], { type: 'application/zip' }), 'p.zip');
  return owner.request(`${BASE}/import`, { method: 'POST', body: form });
};
const jobOf = (response) => response.headers.get('location').split('/').pop();
const wait = async (id) => { for (let i = 0; i < 300; i += 1) { if (db.prepare('SELECT status FROM import_jobs WHERE id = ?').get(id).status !== 'committing') return; await new Promise((r) => setTimeout(r, 100)); } };
// The header always shows an empty cart as "$0.00 (0 Pallets)"; that is not part of the pallet.
const pallet = (html) => html.replace(/<span data-cart-label>[^<]*<\/span>/g, '');
const lot = (n) => db.prepare('SELECT * FROM lots WHERE lot_number = ?').get(n);

describe('pallets with only a lot number and a photo', () => {
  it('imports, and the store shows them without the missing details', async () => {
    const zip = await makeZip({ 'f/pallets.csv': 'lotNumber,photos\r\n7701,a.jpg\r\n7702,a.jpg\r\n', 'f/a.jpg': JPEG });
    const response = await upload(zip);
    const id = jobOf(response);
    const review = await owner.page(`${BASE}/import/${id}`);
    assert.doesNotMatch(review.html, /Fix these problems/);
    assert.match(review.html, /2 pallet\(s\) have no price/);

    await owner.form(`${BASE}/import/${id}/commit`, { confirm: 'yes' });
    await wait(id);
    const row = lot('7701');
    assert.ok(row, 'imported');
    assert.equal(row.division_slug, 'unsorted');
    assert.equal(row.price_cents, 0);
    assert.equal(row.title, '');

    const visitor = new Client(baseUrl);
    const list = await visitor.page('/pallet-lots?q=7701');
    assert.match(list.html, /LOT #7701/, 'shown in All pallets');
    assert.doesNotMatch(pallet(list.html), /\$0\.00|0 Units|undefined|NaN/);
    assert.match(list.html, /Call for the price/);

    const page = await visitor.page('/lots/7701');
    assert.equal(page.response.status, 200);
    assert.match(page.html, /price for this pallet has not been set yet/);
    assert.doesNotMatch(pallet(page.html), /\$0\.00|0 Units|undefined|NaN/);
    assert.equal((await visitor.page('/lots/7701/breakdown')).response.status, 200);
    assert.equal((await visitor.request('/category/unsorted')).status, 404, 'Unsorted is not a public category');
    assert.doesNotMatch((await visitor.page('/')).html, /category\/unsorted/);
  });

  it('cannot be ordered until a price is set, and then can', async () => {
    const buyer = new Client(baseUrl);
    await registerUser(buyer, 'noprice@example.com');
    await buyer.page('/');
    const refused = await buyer.json('POST', '/api/cart/items', { lotNumber: '7701', quantity: 1 });
    assert.equal(refused.status, 409);

    await owner.page(`${BASE}/pallets/${lot('7701').id}`);
    const body = { lotNumber: '7701', kind: 'pallet', division: '', title: '', shortTitle: '', conditionLabel: '', conditionTone: 'amber', conditionGroup: '', units: '', pallets: '1', msrp: '', price: '550', location: '', ribbon: '', stock: '1', minOrder: '1', video: '', manifest: '', images: JSON.parse(lot('7701').gallery_json), mainImage: lot('7701').image_url, confirm: 'yes' };
    const saved = await owner.form(`${BASE}/pallets/${lot('7701').id}`, body);
    assert.equal(saved.status, 303);
    assert.equal(lot('7701').price_cents, 55000);
    assert.equal((await buyer.json('POST', '/api/cart/items', { lotNumber: '7701', quantity: 1 })).status, 200);
  });
});

describe('replace all pallets', () => {
  it('deletes every existing pallet first and needs the word DELETE', async () => {
    const before = db.prepare('SELECT COUNT(*) AS n FROM lots').get().n;
    assert.ok(before > 2);
    const zip = await makeZip({ 'f/pallets.csv': 'lotNumber,division,photos\r\n7801,toys-games,a.jpg\r\n', 'f/a.jpg': JPEG });
    const id = jobOf(await upload(zip, { replaceAll: 'on' }));
    const review = await owner.page(`${BASE}/import/${id}`);
    assert.match(review.html, new RegExp(`DELETES all ${before} pallet`));

    await owner.form(`${BASE}/import/${id}/commit`, { confirm: 'yes' }); // "yes" is not enough
    assert.equal(db.prepare('SELECT status FROM import_jobs WHERE id = ?').get(id).status, 'ready');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM lots').get().n, before, 'nothing was deleted');

    await owner.form(`${BASE}/import/${id}/commit`, { confirm: 'DELETE' });
    await wait(id);
    assert.equal(db.prepare('SELECT status FROM import_jobs WHERE id = ?').get(id).status, 'committed');
    assert.deepEqual(db.prepare('SELECT lot_number FROM lots').all().map((r) => r.lot_number), ['7801']);
    assert.equal(lot('7801').division_slug, 'toys-games');
  });
});

describe('deleting several records at once', () => {
  it('deletes ticked pallets, or everything that matches a filter, and only with DELETE', async () => {
    for (const n of ['7901', '7902', '7903', '7904']) db.prepare("INSERT INTO lots (lot_number, kind, division_slug, image_url, gallery_json) VALUES (?, 'pallet', 'unsorted', '/images/placeholder.svg', '[]')").run(n);
    const ids = ['7901', '7902'].map((n) => lot(n).id);

    const refused = await owner.form(`${BASE}/bulk/pallets/delete`, { ids, confirm: 'yes' });
    assert.equal(refused.status, 303);
    assert.ok(lot('7901'), 'not deleted without DELETE');

    const body = new URLSearchParams({ _csrf: owner.csrfToken, confirm: 'DELETE' });
    ids.forEach((id) => body.append('ids', String(id)));
    await owner.request(`${BASE}/bulk/pallets/delete`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
    assert.equal(lot('7901'), undefined);
    assert.equal(lot('7902'), undefined);
    assert.ok(lot('7903'));

    await owner.form(`${BASE}/bulk/pallets/delete`, { scope: 'all', q: '790', confirm: 'DELETE' });
    assert.equal(lot('7903'), undefined);
    assert.equal(lot('7904'), undefined);
    assert.ok(lot('7801'), 'pallets that do not match the filter are untouched');
    assert.match(db.prepare("SELECT detail FROM controller_audit WHERE action = 'bulk-delete' ORDER BY id DESC").get().detail, /2 pallets/);
  });

  it('deletes subscribers, orders and email records in bulk, and keeps the email record that prevents a resend', async () => {
    const visitor = new Client(baseUrl); await visitor.page('/');
    for (const e of ['a1@example.com', 'a2@example.com']) await visitor.json('POST', '/api/subscribers', { email: e });
    await owner.form(`${BASE}/bulk/subscribers/delete`, { scope: 'all', confirm: 'DELETE' });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM subscribers').get().n, 0);

    const buyer = new Client(baseUrl); await registerUser(buyer, 'bulkorder@example.com');
    await buyer.page('/');
    await buyer.json('POST', '/api/cart/items', { lotNumber: '7801', quantity: 1 }).catch(() => {});
    db.prepare("UPDATE lots SET price_cents = 100, stock = 3 WHERE lot_number = '7801'").run();
    await buyer.json('POST', '/api/cart/items', { lotNumber: '7801', quantity: 1 });
    await buyer.page('/checkout');
    const placed = await buyer.form('/checkout', { deliveryMethod: 'freight', zip: '29601', access: 'commercial' });
    const orderNumber = placed.headers.get('location').split('/').pop();
    db.prepare("INSERT INTO order_emails (kind, trigger_name, order_number, to_address, status) VALUES ('order', 'checkout', ?, 'x@example.com', 'sent')").run(orderNumber);

    const emailIds = db.prepare('SELECT id FROM order_emails WHERE order_number = ?').all(orderNumber).map((r) => r.id);
    await owner.form(`${BASE}/bulk/emails/delete`, { ids: emailIds, confirm: 'DELETE' });
    assert.ok(db.prepare("SELECT 1 FROM order_emails WHERE order_number = ? AND status = 'sent'").get(orderNumber), 'the delivered record of a recent order stays');

    const orderId = db.prepare('SELECT id FROM orders WHERE order_number = ?').get(orderNumber).id;
    await owner.form(`${BASE}/bulk/orders/delete`, { ids: orderId, confirm: 'DELETE' });
    assert.equal(db.prepare('SELECT 1 FROM orders WHERE order_number = ?').get(orderNumber), undefined);
  });

  it('shows tick boxes on every list, and a show/hide eye script is loaded on the sign-in page', async () => {
    for (const url of ['/pallets', '/orders', '/users', '/subscribers', '/emails', '/activity']) {
      const html = (await owner.page(`${BASE}${url}`)).html;
      assert.match(html, /data-bulk-all/, url);
      assert.match(html, /id="bulk-form"/, url);
    }
    assert.match((await new Client(baseUrl).page('/js/components/passwordToggle.js')).html, /Show password/);
  });
});
