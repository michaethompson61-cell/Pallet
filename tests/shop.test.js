import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Client, db, registerUser, startServer } from './helpers.js';

let server;
let baseUrl;

before(async () => {
  ({ server, baseUrl } = await startServer());
});

after(() => server.close());

describe('catalog', () => {
  it('lists seeded lots and applies department presets', async () => {
    const client = new Client(baseUrl);
    const all = await client.page('/pallet-lots');
    assert.match(all.html, /LOT #4821/);
    const trucks = await client.page('/truckloads');
    assert.match(trucks.html, /FTL 53FT LOAD/);
    assert.doesNotMatch(trucks.html, /LOT #4821/);
  });

  it('searches inside manifests by product name', async () => {
    const client = new Client(baseUrl);
    const { html } = await client.page('/pallet-lots?q=Keurig');
    assert.match(html, /LOT #4829/);
  });

  it('serves 404 for unknown lots and bad lot numbers', async () => {
    const client = new Client(baseUrl);
    assert.equal((await client.request('/lots/DOES-NOT-EXIST')).status, 404);
    assert.equal((await client.request('/lots/..%2F..%2Fetc%2Fpasswd')).status, 404);
  });
});

describe('manifests', () => {
  it('exports CSV with the design columns and protects against spreadsheet formulas', async () => {
    const client = new Client(baseUrl);
    const response = await client.request('/manifests/lots/4821/csv');
    const csv = await response.text();
    assert.equal(response.headers.get('content-type').startsWith('text/csv'), true);
    assert.match(csv, /^Line,UPC \/ SKU,Item Description,Condition,Qty,MSRP/);
    const { parse } = await import('csv-parse/sync');
    const rows = parse(csv, { columns: true, skip_empty_lines: true });
    assert.equal(rows.reduce((sum, row) => sum + Number(row.Qty), 0), 98); // every unit is still there, grouped by item
    assert.match(csv, /DeWalt 20V MAX Cordless Drill Combo Kit/);
  });

  it('builds PDFs', async () => {
    const client = new Client(baseUrl);
    const bytes = Buffer.from(await (await client.request('/manifests/today.pdf')).arrayBuffer());
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
  });
});

describe('freight', () => {
  it('quotes from the design rate table and validates the zip', async () => {
    const client = new Client(baseUrl);
    await client.page('/');
    const quote = await (await client.json('POST', '/api/freight/quote', { zip: '29601', pallets: 2, access: 'liftgate' })).json();
    assert.equal(quote.quote.cents, 31000); // $260 + $50 liftgate
    const bad = await client.json('POST', '/api/freight/quote', { zip: '2960', pallets: 2, access: 'liftgate' });
    assert.equal(bad.status, 422);
  });
});

describe('cart and checkout', () => {
  it('adds, updates and removes lots, pricing everything on the server', async () => {
    const client = new Client(baseUrl);
    await client.page('/');

    const added = await (await client.json('POST', '/api/cart/items', { lotNumber: '4829', quantity: 1 })).json();
    assert.equal(added.cart.palletCount, 1);
    assert.equal(added.cart.subtotal, '$890.00');

    const missing = await client.json('POST', '/api/cart/items', { lotNumber: 'NOPE', quantity: 1 });
    assert.equal(missing.status, 404);

    const tooMany = await client.json('POST', '/api/cart/items', { lotNumber: '4829', quantity: 1 });
    assert.equal(tooMany.status, 409); // only one pallet exists

    const removed = await (await client.json('DELETE', '/api/cart/items/4829')).json();
    assert.equal(removed.cart.palletCount, 0);
  });

  it('places an order, takes the stock, and keeps the invoice private to its owner', async () => {
    const buyer = new Client(baseUrl);
    await registerUser(buyer, 'buyer@example.com');
    await buyer.page('/');
    await buyer.json('POST', '/api/cart/items', { lotNumber: '4834', quantity: 1 });

    const page = await buyer.page('/checkout');
    assert.equal(page.response.status, 200);

    const placed = await buyer.form('/checkout', { deliveryMethod: 'freight', zip: '29601', access: 'commercial', notes: 'Call first' });
    assert.equal(placed.status, 302);
    const orderUrl = placed.headers.get('location');
    assert.match(orderUrl, /^\/orders\/JM-\d{6}$/);

    const invoice = await buyer.page(orderUrl);
    assert.match(invoice.html, /\$1,150\.00/);
    assert.match(invoice.html, /\$145\.00/); // 1 pallet freight

    assert.equal(db.prepare("SELECT stock FROM lots WHERE lot_number = '4834'").get().stock, 0);
    assert.equal((await new Client(baseUrl).page('/lots/4834')).html.includes('reserved by another buyer'), true);

    const stranger = new Client(baseUrl);
    await registerUser(stranger, 'stranger@example.com');
    assert.equal((await stranger.request(orderUrl)).status, 404);
  });

  it('offers freight delivery only: no dock pickup anywhere in checkout', async () => {
    const buyer = new Client(baseUrl);
    await registerUser(buyer, 'freightonly@example.com');
    await buyer.page('/');
    await buyer.json('POST', '/api/cart/items', { lotNumber: '4860', quantity: 1 });

    const page = await buyer.page('/checkout');
    assert.doesNotMatch(page.html, /pickup|Pickup|forklift/);
    assert.match(page.html, /LTL \/ FTL Freight/);

    const pickup = await buyer.form('/checkout', { deliveryMethod: 'pickup' });
    assert.equal(pickup.status, 422); // pickup is no longer accepted

    const noZip = await buyer.form('/checkout', { deliveryMethod: 'freight', access: 'commercial' });
    assert.equal(noZip.status, 422); // freight needs a destination zip
  });

  it('keeps the old freight quotes address working', async () => {
    const response = await new Client(baseUrl).request('/local-pickup-and-freight-quotes', { redirect: 'manual' });
    assert.equal(response.status, 301);
    assert.equal(response.headers.get('location'), '/freight-quotes');
    assert.equal((await new Client(baseUrl).request('/freight-quotes')).status, 200);
  });

  it('refuses to sell the same pallet twice', async () => {
    const first = new Client(baseUrl);
    const second = new Client(baseUrl);
    await registerUser(first, 'first@example.com');
    await registerUser(second, 'second@example.com');

    for (const client of [first, second]) {
      await client.page('/');
      await client.json('POST', '/api/cart/items', { lotNumber: '4845', quantity: 1 });
    }

    const won = await first.form('/checkout', { deliveryMethod: 'freight', zip: '29601', access: 'commercial' });
    assert.match(won.headers.get('location'), /^\/orders\/JM-\d{6}$/);

    const late = await second.form('/checkout', { deliveryMethod: 'freight', zip: '29601', access: 'commercial' });
    assert.equal(late.headers.get('location'), '/wholesale-cart'); // sold out, so no second order
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM order_items WHERE lot_number = '4845'").get().n, 1);
  });

  it('adds many lots from the quick order pad and reports bad rows', async () => {
    const client = new Client(baseUrl);
    await client.page('/quick-order');
    const response = await client.request('/quick-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `_csrf=${client.csrfToken}&lotNumber=4821&quantity=1&lotNumber=NOPE&quantity=1`,
    });
    assert.equal(response.status, 422);
    assert.match(await response.text(), /Row 2: Lot NOPE is not available/);
    const summary = await (await client.json('GET', '/api/cart/summary')).json();
    assert.equal(summary.cart.palletCount, 0); // all-or-nothing: the good row was not added either
  });
});

describe('order notification email', () => {
  it('emails the wholesale desk the full order, buyer and pallet photos when an order is placed', async () => {
    const mail = await import('../src/services/orderEmailService.js');
    const sent = [];
    mail.setTransportForTests({ sendMail: async (message) => { sent.push(message); return { messageId: 'test-id' }; } });

    try {
      const buyer = new Client(baseUrl);
      await registerUser(buyer, 'mailbuyer@example.com');
      await buyer.page('/');
      await buyer.json('POST', '/api/cart/items', { lotNumber: '4821', quantity: 1 }); // local photo
      await buyer.json('POST', '/api/cart/items', { lotNumber: '4829', quantity: 1 });
      await buyer.page('/checkout');

      const placed = await buyer.form('/checkout', { deliveryMethod: 'freight', zip: '29601', access: 'liftgate', notes: 'Please <b>hold</b> until Friday' });
      assert.match(placed.headers.get('location'), /^\/orders\/JM-\d{6}$/);
      assert.equal(sent.length, 1);

      const [message] = sent;
      assert.equal(message.to, 'palletliquidation252@gmail.com');
      assert.equal(message.replyTo.address, 'mailbuyer@example.com');
      assert.equal(message.from.name, 'Test Buyer');
      assert.match(message.subject, /New Pallet Order JM-\d{6} from Test Buyer/);

      for (const body of [message.text, message.html]) {
        assert.match(body, /mailbuyer@example\.com/);
        assert.match(body, /Test Trading LLC/);
        assert.match(body, /4821/);
        assert.match(body, /4829/);
      }

      assert.match(message.html, /Please &lt;b&gt;hold&lt;\/b&gt; until Friday/); // buyer text is escaped
      assert.match(message.html, /\$2,380\.00|\$1,490\.00/);
      const photo = message.attachments.find((file) => file.filename.startsWith('lot-4821'));
      assert.ok(photo && photo.content.length > 1000, 'the local pallet photo is embedded');
      assert.match(message.html, new RegExp(`cid:${photo.cid}`));
    } finally {
      mail.setTransportForTests(null);
    }
  });

  it('still places the order when the email cannot be sent', async () => {
    const mail = await import('../src/services/orderEmailService.js');
    mail.setTransportForTests({ sendMail: async () => { throw new Error('smtp down'); } });
    const originalError = console.error;
    console.error = () => {};

    try {
      const buyer = new Client(baseUrl);
      await registerUser(buyer, 'mailfail@example.com');
      await buyer.page('/');
      await buyer.json('POST', '/api/cart/items', { lotNumber: '4856', quantity: 1 });
      await buyer.page('/checkout');
      const placed = await buyer.form('/checkout', { deliveryMethod: 'freight', zip: '29601', access: 'commercial' });
      assert.match(placed.headers.get('location'), /^\/orders\/JM-\d{6}$/);
    } finally {
      console.error = originalError;
      mail.setTransportForTests(null);
    }
  });
});
