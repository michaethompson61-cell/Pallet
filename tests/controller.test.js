import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client, db, registerUser, startServer } from './helpers.js';

const BASE = `/${process.env.CONTROLLER_PATH}`;
const PASSWORD = process.env.CONTROLLER_PASSWORD;
const JPEG = fs.readFileSync(path.join(import.meta.dirname, '../public/images/lots/lot-4821.jpg'));

let server;
let baseUrl;
let mail;
const sent = [];

before(async () => {
  ({ server, baseUrl } = await startServer());
  mail = await import('../src/services/orderEmailService.js');
  mail.setTransportForTests({ sendMail: async (message) => { sent.push(message); return { messageId: `<test-${sent.length}@x>`, rejected: [] }; } });
});

after(() => { mail.setTransportForTests(null); server.close(); });

class Owner extends Client {
  async signIn() {
    await this.page(`${BASE}/login`);
    const response = await this.form(`${BASE}/login`, { password: PASSWORD });
    assert.equal(response.status, 303);
    await this.page(BASE);
    return this;
  }

  post(url, fields = {}, confirm = 'yes') {
    const body = new URLSearchParams({ _csrf: this.csrfToken });
    for (const [key, value] of Object.entries({ ...fields, ...(confirm ? { confirm } : {}) })) for (const item of [].concat(value)) body.append(key, item);
    return this.request(`${BASE}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  }

  async multipart(url, fields = {}, files = [], confirm = 'yes') {
    const form = new FormData();
    form.append('_csrf', this.csrfToken);
    if (confirm) form.append('confirm', confirm);
    for (const [key, value] of Object.entries(fields)) for (const item of [].concat(value)) form.append(key, item);
    for (const file of files) form.append('newImages', new Blob([file.buffer], { type: file.type ?? 'image/jpeg' }), file.name);
    return this.request(`${BASE}${url}`, { method: 'POST', body: form });
  }

  async get(url) { return this.page(`${BASE}${url}`); }

  // The message shown after an action.
  async flashAfter(response) {
    assert.equal(response.status, 303, `expected a redirect, got ${response.status}`);
    const { html } = await this.page(response.headers.get('location'));
    return html.match(/data-flash>([^<]*)</)?.[1]?.replaceAll('&#39;', "'").replaceAll('&#34;', '"').replaceAll('&amp;', '&') ?? '';
  }
}

const lotFields = (overrides = {}) => ({
  lotNumber: '9001', kind: 'pallet', division: 'tools-hardware', title: 'Test Pallet of Power Tools', shortTitle: 'Test Pallet', conditionLabel: 'Grade A Overstock',
  conditionTone: 'green', conditionGroup: 'overstock', units: '40', pallets: '1', msrp: '2,000.00', price: '900', location: 'Dock Z', ribbon: '', stock: '2', minOrder: '1',
  manifest: '885911532014 | Test Drill Kit | Overstock | 229.00\n027242919426 | Test Headphones | Box Damaged | 348.00', ...overrides,
});

const lotRow = (lotNumber) => db.prepare('SELECT * FROM lots WHERE lot_number = ?').get(lotNumber);

describe("access to the Controller's Room", () => {
  it('does not exist at any other address, and nothing on the site links to it', async () => {
    const visitor = new Client(baseUrl);
    for (const url of ['/controllers-room', '/admin', '/controller', `${BASE}x`, '/controllers-room-0000000000000000']) {
      assert.equal((await visitor.request(url)).status, 404, url);
    }
    for (const url of ['/', '/pallet-lots', '/wholesale-cart', '/freight-policies', '/reseller-account', '/robots.txt']) {
      const { html } = await visitor.page(url);
      assert.ok(!html.includes(process.env.CONTROLLER_PATH), `${url} must not reveal the secret address`);
      assert.ok(!/controller/i.test(html.replace(/<script[\s\S]*?<\/script>/g, '')) || url === '/robots.txt', `${url} must not mention the controller`);
    }
  });

  it('sends visitors who are not signed in to the sign-in page, and never caches or indexes it', async () => {
    const visitor = new Client(baseUrl);
    for (const url of ['', '/pallets', '/orders', '/orders/JM-000001', '/emails', '/users', '/settings', '/subscribers.csv', '/activity']) {
      const response = await visitor.request(`${BASE}${url}`);
      assert.equal(response.status, 303, url);
      assert.equal(response.headers.get('location'), `${BASE}/login`, url);
    }
    const login = await visitor.request(`${BASE}/login`);
    assert.equal(login.status, 200);
    assert.match(login.headers.get('x-robots-tag'), /noindex/);
    assert.match(login.headers.get('cache-control'), /no-store/);
    assert.equal(login.headers.get('referrer-policy'), 'no-referrer');
  });

  it('refuses a wrong password and any change from a visitor who is not signed in', async () => {
    const visitor = new Client(baseUrl);
    await visitor.page(`${BASE}/login`);
    const wrong = await visitor.form(`${BASE}/login`, { password: 'not-the-password' });
    assert.equal(wrong.status, 401);
    assert.match(await wrong.text(), /Wrong password/);

    for (const url of ['/pallets', '/pallets/1/delete', '/orders/JM-000001/delete', '/users/1/delete', '/settings/mail']) {
      const response = await visitor.form(`${BASE}${url}`, { confirm: 'DELETE' });
      assert.equal(response.status, 303, url);
      assert.equal(response.headers.get('location'), `${BASE}/login`, url);
    }
    assert.equal((await visitor.page(`${BASE}/login`)).response.status, 200);
  });

  it('signs in with the right password, and a normal shop buyer cannot use the room', async () => {
    const owner = await new Owner(baseUrl).signIn();
    const dashboard = await owner.get('');
    assert.equal(dashboard.response.status, 200);
    assert.match(dashboard.html, /Dashboard/);

    const buyer = new Client(baseUrl);
    await registerUser(buyer, 'not-the-owner@example.com');
    assert.equal((await buyer.request(BASE)).status, 303);
  });

  it('rejects requests without the security token', async () => {
    const owner = await new Owner(baseUrl).signIn();
    const response = await owner.form(`${BASE}/emails/test`, { confirm: 'yes' }, { csrf: false });
    assert.equal(response.status, 403);
  });

  it('signs out after 30 minutes without activity, and on request', async () => {
    const owner = await new Owner(baseUrl).signIn();
    db.prepare("UPDATE sessions SET data = json_set(data, '$.controller.lastSeen', ?) WHERE json_extract(data, '$.controller') IS NOT NULL").run(Date.now() - 31 * 60 * 1000);
    const expired = await owner.request(BASE);
    assert.equal(expired.status, 303);
    assert.equal(expired.headers.get('location'), `${BASE}/login`);

    const again = await new Owner(baseUrl).signIn();
    const out = await again.form(`${BASE}/logout`, {});
    assert.equal(out.status, 303);
    assert.equal((await again.request(BASE)).headers.get('location'), `${BASE}/login`);
  });
});

describe('the "are you sure?" step', () => {
  it('refuses any change that was not confirmed, and any delete without the word DELETE', async () => {
    const owner = await new Owner(baseUrl).signIn();
    const lot = lotRow('4821');

    const noConfirm = await owner.post(`/pallets/${lot.id}`, lotFields({ lotNumber: '4821', price: '1' }), null);
    assert.match(await owner.flashAfter(noConfirm), /not confirmed/);
    assert.equal(lotRow('4821').price_cents, lot.price_cents);

    const yesForDelete = await owner.post(`/pallets/${lot.id}/delete`, {}, 'yes'); // "yes" is not enough to delete
    assert.match(await owner.flashAfter(yesForDelete), /not confirmed/);
    assert.ok(lotRow('4821'), 'the pallet is still there');

    const lowercase = await owner.post(`/pallets/${lot.id}/delete`, {}, 'delete');
    assert.match(await owner.flashAfter(lowercase), /not confirmed/);
    assert.ok(lotRow('4821'));
  });

  it('shows the confirmation box wiring on every form that changes something', async () => {
    const owner = await new Owner(baseUrl).signIn();
    const lot = lotRow('4821');
    for (const url of [`/pallets/${lot.id}`, '/pallets/new', '/emails', '/settings', '/users/1']) {
      const { html } = await owner.get(url);
      const forms = [...html.matchAll(/<form [^>]*method="post"[^>]*>/g)].map((match) => match[0]).filter((tag) => !tag.includes('/logout') && !tag.includes('method="post" action="' + BASE + '/login"'));
      assert.ok(forms.length > 0, url);
      for (const tag of forms) assert.match(tag, /data-confirm=/, `${url}: ${tag}`);
    }
  });
});

describe('pallets', () => {
  it('creates a pallet with an uploaded photo and a manifest, and the store shows it', async () => {
    const owner = await new Owner(baseUrl).signIn();
    await owner.get('/pallets/new');
    const response = await owner.multipart('/pallets', lotFields(), [{ name: 'front.jpg', buffer: JPEG }]);
    const message = await owner.flashAfter(response);
    assert.match(message, /Pallet 9001 was created/);

    const lot = lotRow('9001');
    assert.equal(lot.price_cents, 90000);
    assert.equal(lot.msrp_cents, 200000);
    const gallery = JSON.parse(lot.gallery_json);
    assert.equal(gallery.length, 1);
    assert.match(lot.image_url, /^\/uploads\/lots\/[a-f0-9]{32}\.jpg$/);
    assert.equal(lot.image_url, gallery[0]);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM manifest_lines WHERE lot_id = ?').get(lot.id).n, 2);

    const photo = await new Client(baseUrl).request(lot.image_url);
    assert.equal(photo.status, 200);
    assert.equal(photo.headers.get('content-type'), 'image/jpeg');
    assert.equal(Buffer.from(await photo.arrayBuffer()).length, JPEG.length);

    const shop = await new Client(baseUrl).page('/lots/9001');
    assert.equal(shop.response.status, 200);
    assert.match(shop.html, /Test Pallet of Power Tools/);
    assert.ok(shop.html.includes(lot.image_url));
    assert.match((await new Client(baseUrl).page('/pallet-lots?q=9001')).html, /Test Pallet/);
  });

  it('refuses files that are not real photos, and bad numbers, without saving anything', async () => {
    const owner = await new Owner(baseUrl).signIn();
    const fake = Buffer.from('<?php echo "not a photo"; ?>'.padEnd(200, ' '));
    const bad = await owner.multipart('/pallets', lotFields({ lotNumber: '9002' }), [{ name: 'evil.jpg', buffer: fake }]);
    assert.equal(bad.status, 422);
    const html = await bad.text();
    assert.match(html, /not a JPG, PNG, WebP or GIF/);
    assert.equal(lotRow('9002'), undefined);

    const numbers = await owner.multipart('/pallets', lotFields({ lotNumber: '9002', units: 'many', stock: '-1' }), [{ name: 'ok.jpg', buffer: JPEG }]);
    assert.equal(numbers.status, 422);
    const text = await numbers.text();
    assert.match(text, /Units must be a whole number up to 1,000,000, or left empty/);
    assert.match(text, /Stock must be at least 0/);
    const pricey = await owner.multipart('/pallets', lotFields({ lotNumber: '9002', price: '5000' }), [{ name: 'ok.jpg', buffer: JPEG }]);
    assert.equal(pricey.status, 422);
    assert.match(await pricey.text(), /higher than the MSRP/);
    assert.equal(lotRow('9002'), undefined);
    assert.match(text, /name="images" value="\/uploads\/lots\/[a-f0-9]{32}\.jpg"/, 'the uploaded photo is kept in the re-shown form');

    const noPhoto = await owner.multipart('/pallets', lotFields({ lotNumber: '9002' }), []);
    assert.equal(noPhoto.status, 422);
    assert.match(await noPhoto.text(), /Add at least one photo/);
    const dup = await owner.multipart('/pallets', lotFields({ lotNumber: '4821' }), [{ name: 'ok.jpg', buffer: JPEG }]);
    assert.equal(dup.status, 422);
    assert.match(await dup.text(), /already used by another pallet/);
    const badManifest = await owner.multipart('/pallets', lotFields({ lotNumber: '9002', manifest: 'only two | parts' }), [{ name: 'ok.jpg', buffer: JPEG }]);
    assert.equal(badManifest.status, 422);
    assert.match(await badManifest.text(), /Manifest line 1/);
    const hostile = await owner.multipart('/pallets', lotFields({ lotNumber: '9002', imageUrls: 'https://evil.example.com/x.jpg' }), []);
    assert.equal(hostile.status, 422);
    assert.match(await hostile.text(), /not a usable photo address/);
    assert.equal(lotRow('9002'), undefined);
  });

  it('edits data, adds a second photo, changes the main photo and removes one', async () => {
    const owner = await new Owner(baseUrl).signIn();
    const lot = lotRow('9001');
    const first = lot.image_url;
    const edit = await owner.get(`/pallets/${lot.id}`);
    assert.match(edit.html, /value="Test Pallet"/);

    const second = Buffer.concat([JPEG, Buffer.from('second')]);
    let response = await owner.multipart(`/pallets/${lot.id}`, lotFields({ price: '850', stock: '3', title: 'Edited Title Here', images: first, mainImage: first, ribbon: 'Hot deal' }), [{ name: 'back.jpg', buffer: second }]);
    assert.match(await owner.flashAfter(response), /Pallet 9001 was saved/);
    let row = lotRow('9001');
    assert.equal(row.price_cents, 85000);
    assert.equal(row.stock, 3);
    assert.equal(row.ribbon, 'Hot deal');
    let gallery = JSON.parse(row.gallery_json);
    assert.equal(gallery.length, 2);
    assert.equal(gallery[0], first);

    // make the new photo the main one, drop the first
    const newOne = gallery[1];
    response = await owner.multipart(`/pallets/${lot.id}`, lotFields({ images: [first, newOne], mainImage: newOne }), []);
    await owner.flashAfter(response);
    row = lotRow('9001');
    assert.deepEqual(JSON.parse(row.gallery_json), [newOne, first]);
    assert.equal(row.image_url, newOne);

    response = await owner.multipart(`/pallets/${lot.id}`, lotFields({ images: [newOne] }), []);
    await owner.flashAfter(response);
    assert.deepEqual(JSON.parse(lotRow('9001').gallery_json), [newOne]);
    const uploads = path.join(process.env.UPLOAD_DIR, 'lots');
    assert.ok(!fs.existsSync(path.join(uploads, path.basename(first))), 'the removed photo file is deleted');
    assert.ok(fs.existsSync(path.join(uploads, path.basename(newOne))));

    // the manifest is replaced by what was sent
    response = await owner.multipart(`/pallets/${lot.id}`, lotFields({ images: [newOne], manifest: '885911532014 | Only Item | Overstock | 10' }), []);
    await owner.flashAfter(response);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM manifest_lines WHERE lot_id = ?').get(lot.id).n, 1);
  });

  it('a pallet with orders can be deleted and the order keeps its record; the photo file is removed', async () => {
    const owner = await new Owner(baseUrl).signIn();
    const lot = lotRow('9001');
    const photo = path.join(process.env.UPLOAD_DIR, 'lots', path.basename(lot.image_url));
    assert.ok(fs.existsSync(photo));

    const buyer = new Client(baseUrl);
    await registerUser(buyer, 'orders-9001@example.com');
    await buyer.page('/');
    await buyer.json('POST', '/api/cart/items', { lotNumber: '9001', quantity: 1 });
    await buyer.page('/checkout');
    const placed = await buyer.form('/checkout', { deliveryMethod: 'freight', zip: '29601', access: 'commercial' });
    const orderNumber = placed.headers.get('location').split('/').pop();

    const detail = await owner.get(`/pallets/${lot.id}`);
    assert.match(detail.html, /appears in <strong>1 order/);

    const response = await owner.post(`/pallets/${lot.id}/delete`, {}, 'DELETE');
    assert.match(await owner.flashAfter(response), /Pallet 9001 was deleted/);
    assert.equal(lotRow('9001'), undefined);
    assert.ok(!fs.existsSync(photo));

    const item = db.prepare('SELECT i.* FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.order_number = ?').get(orderNumber);
    assert.equal(item.lot_id, null);
    assert.equal(item.lot_number, '9001');
    assert.equal(item.unit_price_cents, 90000);
    assert.match((await owner.get(`/orders/${orderNumber}`)).html, /#9001/);
  });
});

describe('orders and their emails', () => {
  async function placeOrder(email, lotNumber = '4829', extra = {}) {
    const buyer = new Client(baseUrl);
    await registerUser(buyer, email);
    await buyer.page('/');
    await buyer.json('POST', '/api/cart/items', { lotNumber, quantity: 1 });
    await buyer.page('/checkout');
    const placed = await buyer.form('/checkout', { deliveryMethod: 'freight', zip: '29601', access: 'liftgate', notes: 'Hold please', ...extra });
    return { buyer, orderNumber: placed.headers.get('location').split('/').pop() };
  }

  it('records every order email, and shows the buyer, the items and the email record in the room', async () => {
    sent.length = 0;
    const { orderNumber } = await placeOrder('ordermail@example.com');
    assert.equal(sent.length, 1);
    const records = db.prepare('SELECT * FROM order_emails WHERE order_number = ?').all(orderNumber);
    assert.equal(records.length, 1);
    assert.equal(records[0].status, 'sent');
    assert.equal(records[0].to_address, 'palletliquidation252@gmail.com');
    assert.equal(records[0].trigger_name, 'checkout');
    assert.ok(!JSON.stringify(records[0]).includes('ordermail@example.com'), 'the log holds no buyer details');

    const owner = await new Owner(baseUrl).signIn();
    const list = await owner.get('/orders?q=ordermail');
    assert.match(list.html, new RegExp(orderNumber));
    const detail = await owner.get(`/orders/${orderNumber}`);
    for (const text of ['ordermail@example.com', 'Test Trading LLC', '#4829', 'Hold please', 'Freight to zip 29601', '$890.00', 'sent']) assert.ok(detail.html.includes(text), text);
    assert.match((await owner.get('/emails')).html, new RegExp(orderNumber));
  });

  it('records a failure, shows why, and sends it again from the room', async () => {
    const original = mail;
    let calls = 0;
    mail.setTransportForTests({ sendMail: async (message) => { calls += 1; if (calls === 1) throw Object.assign(new Error('Invalid login: 535 bad credentials'), { code: 'EAUTH' }); sent.push(message); return { messageId: '<ok@x>', rejected: [] }; } });
    const log = console.error; console.error = () => {};
    const { orderNumber } = await placeOrder('failmail@example.com', '4834');
    console.error = log;

    const failed = db.prepare('SELECT * FROM order_emails WHERE order_number = ?').all(orderNumber);
    assert.equal(failed.length, 1);
    assert.equal(failed[0].status, 'failed');
    assert.match(failed[0].error, /EAUTH: Invalid login/);

    const owner = await new Owner(baseUrl).signIn();
    assert.match((await owner.get(`/orders/${orderNumber}`)).html, /EAUTH: Invalid login/);
    assert.match((await owner.get('/emails')).html, /still without a delivered email/);

    const before = sent.length;
    const response = await owner.post(`/orders/${orderNumber}/resend-email`);
    assert.match(await owner.flashAfter(response), /was sent/);
    assert.equal(sent.length, before + 1);
    assert.match(sent.at(-1).subject, new RegExp(`New Pallet Order ${orderNumber}`));
    const statuses = db.prepare('SELECT status, trigger_name FROM order_emails WHERE order_number = ? ORDER BY id').all(orderNumber);
    assert.deepEqual(statuses.map((row) => `${row.status}/${row.trigger_name}`), ['failed/checkout', 'sent/resend']);
    original.setTransportForTests({ sendMail: async (message) => { sent.push(message); return { messageId: '<t@x>', rejected: [] }; } });
  });

  it('retries orders that have no delivered email, and does not send twice', async () => {
    const log = console.error; console.error = () => {};
    mail.setTransportForTests({ sendMail: async () => { throw new Error('connection timeout'); } });
    const { orderNumber } = await placeOrder('retry@example.com', '4837');
    console.error = log;
    mail.setTransportForTests({ sendMail: async (message) => { sent.push(message); return { messageId: '<r@x>', rejected: [] }; } });

    const before = sent.length;
    const result = await mail.retryPending({ minAgeMinutes: 0 });
    assert.ok(result.sent >= 1);
    assert.ok(sent.slice(before).some((message) => message.subject.includes(orderNumber)));
    const again = await mail.retryPending({ minAgeMinutes: 0 });
    assert.equal(again.tried, 0, 'nothing is sent twice');
  });

  it('keeps orders (and tries again later) when email was not set up, and says so', async () => {
    mail.setTransportForTests(null);
    const { env } = await import('../src/config/env.js');
    const saved = { ...env.mail };
    Object.assign(env.mail, { user: null, pass: null });
    const warn = console.warn; console.warn = () => {};
    const { orderNumber } = await placeOrder('nomail@example.com', '4840');
    console.warn = warn;

    const record = db.prepare('SELECT * FROM order_emails WHERE order_number = ?').get(orderNumber);
    assert.equal(record.status, 'skipped');
    assert.ok(db.prepare('SELECT 1 FROM orders WHERE order_number = ?').get(orderNumber), 'the order is saved');

    const owner = await new Owner(baseUrl).signIn();
    assert.match((await owner.get('')).html, /Order emails are NOT being sent/);
    assert.match(await owner.flashAfter(await owner.post(`/orders/${orderNumber}/resend-email`)), /email is not set up yet/);
    assert.match(await owner.flashAfter(await owner.post('/emails/test')), /not set up/);

    Object.assign(env.mail, saved);
    mail.setTransportForTests({ sendMail: async (message) => { sent.push(message); return { messageId: '<n@x>', rejected: [] }; } });
    const response = await owner.post('/emails/send-pending');
    assert.match(await owner.flashAfter(response), /waiting order email\(s\) were sent/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM order_emails WHERE order_number = ? AND status = 'sent'").get(orderNumber).n, 1);
  });

  it('sends a test email and checks the connection', async () => {
    const owner = await new Owner(baseUrl).signIn();
    const before = sent.length;
    assert.match(await owner.flashAfter(await owner.post('/emails/test')), /Test email sent to palletliquidation252@gmail\.com/);
    assert.equal(sent.length, before + 1);
    assert.equal(db.prepare("SELECT status FROM order_emails WHERE kind = 'test' ORDER BY id DESC").get().status, 'sent');
    assert.match(await owner.flashAfter(await owner.post('/emails/verify')), /Connected/);
  });

  it('changes an order status, returns pallets to stock on cancel, and cannot reopen a cancelled order', async () => {
    const owner = await new Owner(baseUrl).signIn();
    const { orderNumber } = await placeOrder('status@example.com', '4845');
    const lot = lotRow('4845');
    assert.equal(lot.stock, 0);

    assert.match(await owner.flashAfter(await owner.post(`/orders/${orderNumber}/status`, { status: 'paid' })), /now "paid"/);
    assert.equal(db.prepare('SELECT status FROM orders WHERE order_number = ?').get(orderNumber).status, 'paid');
    assert.match(await owner.flashAfter(await owner.post(`/orders/${orderNumber}/status`, { status: 'nonsense' })), /valid status/);
    assert.match(await owner.flashAfter(await owner.post(`/orders/${orderNumber}/status`, { status: 'paid' })), /already "paid"/);

    assert.match(await owner.flashAfter(await owner.post(`/orders/${orderNumber}/status`, { status: 'cancelled', restock: 'on' })), /1 pallet\(s\) were returned to stock/);
    assert.equal(lotRow('4845').stock, 1);
    assert.match(await owner.flashAfter(await owner.post(`/orders/${orderNumber}/status`, { status: 'reserved' })), /cancelled order cannot be changed/);
    assert.equal(lotRow('4845').stock, 1);
  });

  it('deletes an order only with DELETE, optionally returning its pallets; the email log stays', async () => {
    const owner = await new Owner(baseUrl).signIn();
    const { orderNumber } = await placeOrder('delorder@example.com', '4851');
    const lot = lotRow('4851');
    assert.equal(lot.stock, 0);

    assert.match(await owner.flashAfter(await owner.post(`/orders/${orderNumber}/delete`, {}, 'yes')), /not confirmed/);
    assert.ok(db.prepare('SELECT 1 FROM orders WHERE order_number = ?').get(orderNumber));

    assert.match(await owner.flashAfter(await owner.post(`/orders/${orderNumber}/delete`, { restock: 'on' }, 'DELETE')), /was deleted. 1 pallet\(s\) were returned/);
    assert.equal(db.prepare('SELECT 1 FROM orders WHERE order_number = ?').get(orderNumber), undefined);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM order_items WHERE lot_number = ?').get('4851').n, 0);
    assert.equal(lotRow('4851').stock, 1);
    assert.ok(db.prepare('SELECT 1 FROM order_emails WHERE order_number = ?').get(orderNumber));
    assert.match(await owner.flashAfter(await owner.post(`/orders/${orderNumber}/delete`, {}, 'DELETE')), /not found/);
  });
});

describe('users, subscribers, settings and the activity log', () => {
  it('edits a buyer, resets a password (signing them out), and deletes the account keeping its orders anonymous', async () => {
    const owner = await new Owner(baseUrl).signIn();
    const buyer = new Client(baseUrl);
    await registerUser(buyer, 'managed@example.com');
    const user = db.prepare("SELECT * FROM users WHERE email = 'managed@example.com'").get();

    await owner.get(`/users/${user.id}`);
    let response = await owner.post(`/users/${user.id}`, { fullName: 'Renamed Buyer', businessName: 'New Biz LLC', email: 'managed2@example.com', phone: '(555) 777-1212', newPassword: '' });
    assert.match(await owner.flashAfter(response), /Saved the details of Renamed Buyer/);
    assert.equal(db.prepare('SELECT full_name FROM users WHERE id = ?').get(user.id).full_name, 'Renamed Buyer');

    response = await owner.post(`/users/${user.id}`, { fullName: 'Renamed Buyer', businessName: 'New Biz LLC', email: 'registered-elsewhere', phone: '(555) 777-1212', newPassword: '' });
    assert.equal(response.status, 422);
    const other = db.prepare("SELECT email FROM users WHERE email != 'managed2@example.com' LIMIT 1").get().email;
    response = await owner.post(`/users/${user.id}`, { fullName: 'Renamed Buyer', businessName: 'New Biz LLC', email: other, phone: '(555) 777-1212', newPassword: '' });
    assert.equal(response.status, 409);

    assert.equal((await buyer.request('/reseller-account')).status, 200);
    response = await owner.post(`/users/${user.id}`, { fullName: 'Renamed Buyer', businessName: 'New Biz LLC', email: 'managed2@example.com', phone: '(555) 777-1212', newPassword: 'a-brand-new-password' });
    assert.match(await owner.flashAfter(response), /signed out everywhere/);
    assert.match((await buyer.page('/reseller-account')).html, /Sign In|Register|login/i);
    const login = new Client(baseUrl);
    await login.page('/reseller-account');
    assert.equal((await login.form('/reseller-account/login', { email: 'managed2@example.com', password: 'a-brand-new-password' })).status, 302);

    // an order, then delete
    await login.page('/');
    await login.json('POST', '/api/cart/items', { lotNumber: '4856', quantity: 1 });
    await login.page('/checkout');
    await login.form('/checkout', { deliveryMethod: 'freight', zip: '29601', access: 'commercial' });
    assert.match(await owner.flashAfter(await owner.post(`/users/${user.id}/delete`, {}, 'yes')), /not confirmed/);
    assert.match(await owner.flashAfter(await owner.post(`/users/${user.id}/delete`, {}, 'DELETE')), /past orders stay on file without personal details/);
    const gone = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    assert.equal(gone.full_name, 'Deleted account');
    assert.ok(gone.email.endsWith('@deleted.invalid'));
    assert.match((await owner.get(`/users/${user.id}`)).html, /This account was deleted/);
    const afterDelete = await login.request('/checkout');
    assert.equal(afterDelete.status, 302, 'the deleted buyer is signed out everywhere');
    assert.match(afterDelete.headers.get('location'), /^\/reseller-account\?returnTo=/);
  });

  it('lists subscribers, exports them safely, and removes one', async () => {
    const owner = await new Owner(baseUrl).signIn();
    const visitor = new Client(baseUrl);
    await visitor.page('/');
    await visitor.json('POST', '/api/subscribers', { email: 'sub@example.com' });
    db.prepare("INSERT OR IGNORE INTO subscribers (email) VALUES ('=cmd@example.com')").run();
    assert.match((await owner.get('/subscribers')).html, /sub@example\.com/);
    const csv = await owner.request(`${BASE}/subscribers.csv`);
    assert.match(csv.headers.get('content-type'), /text\/csv/);
    const body = await csv.text();
    assert.match(body, /"sub@example\.com"/);
    assert.match(body, /"'=cmd@example\.com"/, 'spreadsheet formulas are neutralised');

    const id = db.prepare("SELECT id FROM subscribers WHERE email = 'sub@example.com'").get().id;
    assert.match(await owner.flashAfter(await owner.post(`/subscribers/${id}/delete`, {}, 'yes')), /not confirmed/);
    assert.match(await owner.flashAfter(await owner.post(`/subscribers/${id}/delete`, {}, 'DELETE')), /was removed/);
  });

  it('saves store details, and every page of the store shows them', async () => {
    const owner = await new Owner(baseUrl).signIn();
    await owner.get('/settings');
    const response = await owner.post('/settings/store', { name: "Jeff's Mega Store", tagline: 'Wholesale & Liquidation Depot', addressName: 'Flea Town USA', street: '1 New Street', city: 'Shelby', state: 'NC', zip: '28150', phoneDisplay: '+1 (704) 555-0188', email: 'palletliquidation252@gmail.com', reservationMinutes: '45' });
    assert.match(await owner.flashAfter(response), /Store details were saved/);
    const { html } = await new Client(baseUrl).page('/');
    assert.ok(!html.includes('1 New Street'), 'the address is not shown on the public pages');
    assert.match(html, /tel:\+17045550188/);
    assert.match(html, /\(704\) 555-0188/);
    assert.equal(JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'store'").get().value).reservationMinutes, 45);

    const bad = await owner.post('/settings/store', { name: 'X', tagline: '', addressName: '', street: '', city: '', state: '', zip: '12', phoneDisplay: 'x', email: 'nope', reservationMinutes: '0' });
    assert.equal(bad.status, 422);
    assert.match((await new Client(baseUrl).page('/')).html, /\(704\) 555-0188/, 'a rejected save leaves the earlier values in place');
  });

  it('saves freight rates, which change the quote and the order total', async () => {
    const owner = await new Owner(baseUrl).signIn();
    const form = { transit: '2-3 Business Days', palletLabel: ['1 Pallet (approx 650 lbs)', '2 Pallets (approx 1,300 lbs)', '4 Pallets (Half Truck / 2,600 lbs)', 'Full Truckload (24 Pallets / FTL)'], palletRate: ['200', '260', '480', '1850'], accessLabel: ['Commercial Loading Dock (Free)', 'Liftgate Service Required (+$60)', 'Residential / Limited Access (+$75)'], accessFee: ['0', '60', '75'] };
    await owner.get('/settings');
    assert.match(await owner.flashAfter(await owner.post('/settings/freight', form)), /Freight rates were saved/);

    const visitor = new Client(baseUrl);
    await visitor.page('/');
    const quote = await visitor.json('POST', '/api/freight/quote', { zip: '29601', pallets: 1, access: 'liftgate' });
    assert.match(JSON.stringify(await quote.json()), /\$260\.00/);

    const bad = await owner.post('/settings/freight', { ...form, palletRate: ['abc', '260', '480', '1850'] });
    assert.equal(bad.status, 422);
    const short = await owner.post('/settings/freight', { ...form, palletRate: ['1', '2'] });
    assert.equal(short.status, 422);
  });

  it('saves email settings with the password encrypted, and never shows it again', async () => {
    const owner = await new Owner(baseUrl).signIn();
    const { env } = await import('../src/config/env.js');
    const before = { ...env.mail };
    await owner.get('/settings');
    const response = await owner.post('/settings/mail', { notifyTo: 'desk@example.com', host: 'smtp.example.com', port: '587', secure: 'false', user: 'sender@example.com', from: '', password: 'super-secret-app-password' });
    assert.match(await owner.flashAfter(response), /Email settings were saved/);

    const stored = db.prepare("SELECT value FROM settings WHERE key = 'mail'").get().value;
    assert.ok(!stored.includes('super-secret-app-password'), 'the password is not stored in plain text');
    assert.match(stored, /"passwordEnc":"v1:/);
    assert.equal(env.mail.pass, 'super-secret-app-password');
    assert.deepEqual([env.mail.notifyTo, env.mail.host, env.mail.port, env.mail.secure, env.mail.user, env.mail.from], ['desk@example.com', 'smtp.example.com', 587, false, 'sender@example.com', 'sender@example.com']);

    const page = (await owner.get('/settings')).html;
    assert.ok(!page.includes('super-secret-app-password'));
    assert.match(page, /A password with <strong>25 characters<\/strong> is saved for sender@example\.com/);

    // leaving the password empty keeps it; the remove box clears it
    await owner.post('/settings/mail', { notifyTo: 'desk@example.com', host: 'smtp.example.com', port: '587', secure: 'false', user: 'sender@example.com', from: '', password: '' });
    assert.equal(env.mail.pass, 'super-secret-app-password');
    await owner.post('/settings/mail', { notifyTo: 'desk@example.com', host: 'smtp.example.com', port: '587', secure: 'false', user: 'sender@example.com', from: '', password: '', clearPassword: 'on' });
    assert.equal(env.mail.pass, null);

    const bad = await owner.post('/settings/mail', { notifyTo: 'not-an-email', host: 'bad host!', port: '99999', secure: 'auto', user: '', from: '', password: '' });
    assert.equal(bad.status, 422);

    const restore = await owner.post('/settings/mail', { notifyTo: 'palletliquidation252@gmail.com', host: before.host, port: String(before.port), secure: 'auto', user: '', from: '', password: '' });
    assert.equal(restore.status, 303);
  });

  it('writes every change and sign-in to the activity log', async () => {
    const owner = await new Owner(baseUrl).signIn();
    const actions = db.prepare('SELECT DISTINCT action FROM controller_audit').all().map((row) => row.action);
    for (const action of ['login', 'login-failed', 'pallet-created', 'pallet-updated', 'pallet-deleted', 'order-status', 'order-deleted', 'user-deleted', 'settings-store', 'settings-mail', 'email-test']) assert.ok(actions.includes(action), action);
    const page = await owner.get('/activity');
    assert.match(page.html, /settings-mail/);
    assert.ok(!page.html.includes('super-secret-app-password'));
  });
});

describe('everything on the public side still works for buyers', () => {
  it('lets a buyer see a pallet photo uploaded in the room and order it end to end', async () => {
    const owner = await new Owner(baseUrl).signIn();
    await owner.get('/pallets/new');
    await owner.multipart('/pallets', lotFields({ lotNumber: '9100' }), [{ name: 'a.jpg', buffer: JPEG }, { name: 'b.jpg', buffer: Buffer.concat([JPEG, Buffer.from('b')]) }], 'yes');
    const lot = lotRow('9100');
    assert.equal(JSON.parse(lot.gallery_json).length, 2);
    sent.length = 0;
    const buyer = new Client(baseUrl);
    await registerUser(buyer, 'final@example.com');
    await buyer.page('/');
    await buyer.json('POST', '/api/cart/items', { lotNumber: '9100', quantity: 2 });
    await buyer.page('/checkout');
    const placed = await buyer.form('/checkout', { deliveryMethod: 'freight', zip: '29601', access: 'commercial' });
    assert.match(placed.headers.get('location'), /^\/orders\/JM-\d{6}$/);
    assert.equal(sent.length, 1);
    const id = path.basename(lot.image_url).slice(0, 32);
    const medium = fs.statSync(path.join(process.env.UPLOAD_DIR, 'lots', `${id}-w960.jpg`)).size;
    assert.ok(sent[0].attachments.some((file) => file.filename.startsWith('lot-9100') && file.content.length === medium), 'the medium-size copy of the uploaded photo is attached to the order email');
    assert.equal(lotRow('9100').stock, 0);
  });
});
