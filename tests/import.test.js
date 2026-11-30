import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import yazl from 'yazl';
import { Client, db, startServer } from './helpers.js';

const BASE = `/${process.env.CONTROLLER_PATH}`;
const PASSWORD = process.env.CONTROLLER_PASSWORD;
const fixture = (name) => fs.readFileSync(path.join(import.meta.dirname, 'fixtures', name));
const PHOTO_A = fixture('photo-a.jpg');
const PHOTO_B = fixture('photo-b.jpg');
const PHOTO_C = fixture('photo-c.jpg');

let server;
let baseUrl;
let owner;

before(async () => {
  ({ server, baseUrl } = await startServer());
  owner = new Client(baseUrl);
  await owner.page(`${BASE}/login`);
  await owner.form(`${BASE}/login`, { password: PASSWORD });
  await owner.page(BASE);
});

after(() => server.close());

// Builds a ZIP from { 'path/name': Buffer | string }.
function makeZip(files) {
  return new Promise((resolve) => {
    const archive = new yazl.ZipFile();
    for (const [name, content] of Object.entries(files)) archive.addBuffer(Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'), name);
    const chunks = [];
    archive.outputStream.on('data', (chunk) => chunks.push(chunk));
    archive.outputStream.on('end', () => resolve(Buffer.concat(chunks)));
    archive.end();
  });
}

const PALLETS_HEADER = 'lotNumber,action,division,title,shortTitle,conditionLabel,conditionTone,conditionGroup,kind,units,pallets,msrp,price,location,stock,minOrder,ribbon,flash,featured,video,photos';
const MANIFEST_HEADER = 'lotNumber,upc,description,condition,msrp,quantity,photo';

const palletRow = (overrides) => {
  const row = { lotNumber: '7001', action: 'create', division: 'tools-hardware', title: 'Import Test Pallet One', shortTitle: 'Import Pallet', conditionLabel: 'Grade A Overstock', conditionTone: 'green', conditionGroup: 'overstock', kind: 'pallet', units: '6', pallets: '1', msrp: '2000', price: '900', location: 'Dock A', stock: '1', minOrder: '1', ribbon: '', flash: 'no', featured: 'no', video: '', photos: 'front.jpg;side.jpg', ...overrides };
  return Object.values(row).map((value) => (String(value).includes(',') ? `"${value}"` : value)).join(',');
};

const folder = (name, files) => Object.fromEntries(Object.entries(files).map(([file, content]) => [`${name}/${file}`, content]));

// Uploads a ZIP the way the browser does (multipart with the token), and returns the response.
async function upload(zipBuffer, fileName = 'import.zip', client = owner) {
  const form = new FormData();
  form.append('_csrf', client.csrfToken);
  form.append('bundle', new Blob([zipBuffer], { type: 'application/zip' }), fileName);
  return client.request(`${BASE}/import`, { method: 'POST', body: form });
}

const flashOf = async (client, response) => {
  const location = response.headers.get('location');
  const { html } = await client.page(location);
  return html.match(/data-flash>([^<]*)</)?.[1]?.replaceAll('&#39;', "'").replaceAll('&amp;', '&') ?? '';
};

// The page escapes quotes and apostrophes; decode them so the messages can be read as written.
const readable = (html) => html.replace(/&quot;|&#34;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

const reviewIdFrom = (response) => response.headers.get('location').split('/').pop();

async function waitFor(check, timeoutMs = 60000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('timed out waiting for the import to finish');
}

const jobStatus = (id) => db.prepare('SELECT status, message FROM import_jobs WHERE id = ?').get(id);
const lot = (number) => db.prepare('SELECT * FROM lots WHERE lot_number = ?').get(number);

describe('the import folder: review', () => {
  it('reads a folder with two pallets, groups repeated items, matches photos without regard to case, and shows the review', async () => {
    const zip = await makeZip(folder('my-pallets', {
      'pallets.csv': `${PALLETS_HEADER}\r\n${palletRow({})}\r\n${palletRow({ lotNumber: '7002', title: 'Import Test Pallet Two, Gadgets', shortTitle: 'Gadgets', units: '1', msrp: '500', price: '150', photos: 'FRONT.JPG' })}\r\n`,
      'manifest.csv': `${MANIFEST_HEADER}\r\n7001,885911532014,DeWalt Drill Kit,Overstock,229.00,3,drill.jpg\r\n7001,885911532014,DeWalt Drill Kit,Overstock,229.00,2,\r\n7001,027242919426,Wireless Headphones,Box Damaged,348.00,,headphones.jpg\r\n7002,190199000000,Phone Cable,Overstock,19.99,1,\r\n`,
      'images/front.jpg': PHOTO_A,
      'images/side.jpg': PHOTO_B,
      'images/drill.jpg': PHOTO_C,
      'images/headphones.jpg': PHOTO_A,
    }));

    const response = await upload(zip, 'my-pallets.zip');
    assert.equal(response.status, 303);
    const id = reviewIdFrom(response);
    assert.match(id, /^[a-f0-9]{32}$/);

    const review = await owner.page(`${BASE}/import/${id}`);
    assert.match(review.html, /Import 2 pallet\(s\)/);
    assert.match(review.html, /Pallets in this folder/);
    assert.match(review.html, /DeWalt Drill Kit/);
    assert.match(review.html, /Phone Cable/);
    assert.ok(review.html.includes(`/import/${id}/photos/`), 'the staged photos are shown in the review');
    assert.ok(!/Fix these problems/.test(review.html));

    const summary = JSON.parse(db.prepare('SELECT summary_json FROM import_jobs WHERE id = ?').get(id).summary_json);
    assert.equal(summary.pallets, 2);
    assert.equal(summary.creates, 2);
    assert.equal(summary.items, 3); // drill (grouped), headphones, phone cable
    assert.equal(summary.errors, 0);

    // The lot whose units do not match its items is noted, not blocked.
    const plan = JSON.parse(db.prepare('SELECT plan_json FROM import_jobs WHERE id = ?').get(id).plan_json);
    const drill = plan.pallets[0].lines.find((line) => line.upc === '885911532014');
    assert.equal(drill.qty, 5, 'the two rows for the same drill are added together');
    assert.ok(plan.warnings.some((message) => message.includes('lot 7001') && message.includes('add up to 6')) === false, 'a matching total is not warned');
    assert.equal(plan.pallets[1].photos.length, 1, 'FRONT.JPG matches front.jpg');
  });

  it('shows every problem in the review and does not allow the import', async () => {
    const zip = await makeZip(folder('bad', {
      'pallets.csv': `${PALLETS_HEADER}\r\n${palletRow({ lotNumber: '7010', photos: 'missing.jpg' })}\r\n${palletRow({ lotNumber: '4821', action: 'create' })}\r\n${palletRow({ lotNumber: '7011', price: '5000', msrp: '2000', photos: 'front.jpg' })}\r\n${palletRow({ lotNumber: '7012', division: 'no-such-category', photos: 'front.jpg' })}\r\n`,
      'manifest.csv': `${MANIFEST_HEADER}\r\n9999,885911532014,Orphan Item,Overstock,10.00,1,\r\n7011,AB,Bad UPC Item,Overstock,10.00,1,\r\n7011,885911532099,Good Item,Overstock,10.00,0,\r\n`,
      'images/front.jpg': PHOTO_A,
    }));

    const response = await upload(zip, 'bad.zip');
    const id = reviewIdFrom(response);
    const review = await owner.page(`${BASE}/import/${id}`);
    const shown = readable(review.html);

    assert.match(shown, /Fix these problems/);
    for (const expected of [
      /pallets\.csv line 2: the photo "missing\.jpg" is not in the folder/,
      /pallets\.csv line 3: lot 4821 already exists in the store/,
      /pallets\.csv line 4: The price is higher than the MSRP/,
      /pallets\.csv line 5: the category "no-such-category" is not one of/,
      /manifest\.csv line 2: lot 9999 is not listed in pallets\.csv/,
      /manifest\.csv line 3: the UPC "AB" must be 4-24 letters or digits/,
      /manifest\.csv line 4: the quantity must be a whole number from 1 to 10,000/,
    ]) {
      assert.match(shown, expected);
    }
    assert.ok(!/Import \d+ pallet\(s\)<\/button>/.test(shown), 'there is no Import button while there are problems');

    const commit = await owner.form(`${BASE}/import/${id}/commit`, { confirm: 'yes' });
    assert.match(await flashOf(owner, commit), /still has problems, so nothing was imported/);
    assert.equal(lot('7010'), undefined);
    assert.equal(lot('7011'), undefined);
  });

  it('refuses a folder that is not usable, with a clear reason', async () => {
    const cases = [
      [await makeZip(folder('x', { 'manifest.csv': `${MANIFEST_HEADER}\r\n` })), /needs a file called pallets\.csv/],
      [await makeZip(folder('x', { 'pallets.csv': `lotNumber,title\r\n7020,Only two columns\r\n` })), /missing the column\(s\)/],
      [await makeZip(folder('x', { 'pallets.csv': `${PALLETS_HEADER}\r\n` })), /no pallets in it/],
      [Buffer.from('this is not a zip file at all, just text'), /not a valid ZIP file/],
    ];

    for (const [zip, expected] of cases) {
      const response = await upload(zip, 'case.zip');
      assert.equal(response.status, 303);
      assert.match(await flashOf(owner, response), expected);
    }
  });

  it('rejects an upload from someone who is not signed in, and never stores it', async () => {
    const before = db.prepare('SELECT COUNT(*) AS n FROM import_jobs').get().n;
    const visitor = new Client(baseUrl);
    await visitor.page(`${BASE}/login`);
    const form = new FormData();
    form.append('_csrf', 'not-the-token');
    form.append('bundle', new Blob([await makeZip(folder('x', { 'pallets.csv': `${PALLETS_HEADER}\r\n${palletRow({ lotNumber: '7090' })}\r\n` }))]), 'x.zip');
    const response = await visitor.request(`${BASE}/import`, { method: 'POST', body: form });
    assert.notEqual(response.status, 200);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM import_jobs').get().n, before);
    assert.equal(lot('7090'), undefined);
  });

  it('serves a staged photo only to the owner, and only for real review files', async () => {
    const zip = await makeZip(folder('p', { 'pallets.csv': `${PALLETS_HEADER}\r\n${palletRow({ lotNumber: '7030', photos: 'front.jpg' })}\r\n`, 'front.jpg': PHOTO_A }));
    const id = reviewIdFrom(await upload(zip, 'p.zip'));
    const shown = await owner.request(`${BASE}/import/${id}/photos/0.jpg`);
    assert.equal(shown.status, 200);
    assert.equal(shown.headers.get('content-type'), 'image/jpeg');
    assert.match(shown.headers.get('cache-control'), /private/);
    assert.equal((await owner.request(`${BASE}/import/${id}/photos/..%2F..%2Fsecret.jpg`)).status, 404);
    assert.equal((await owner.request(`${BASE}/import/${id}/photos/9.jpg`)).status, 404);
    assert.equal((await new Client(baseUrl).request(`${BASE}/import/${id}/photos/0.jpg`)).headers.get('location'), `${BASE}/login`);
    await owner.form(`${BASE}/import/${id}/discard`, { confirm: 'yes' });
  });
});

describe('the import folder: writing it to the store', () => {
  let importId;

  it('imports the reviewed folder in the background, creates the pallets, keeps the item photos and tidies up', async () => {
    const zip = await makeZip(folder('good', {
      'pallets.csv': `${PALLETS_HEADER}\r\n${palletRow({})}\r\n${palletRow({ lotNumber: '7002', title: 'Import Test Pallet Two, Gadgets', shortTitle: 'Gadgets', units: '1', msrp: '500', price: '150', photos: 'FRONT.JPG' })}\r\n`,
      'manifest.csv': `${MANIFEST_HEADER}\r\n7001,885911532014,DeWalt Drill Kit,Overstock,229.00,3,drill.jpg\r\n7001,885911532014,DeWalt Drill Kit,Overstock,229.00,2,\r\n7001,027242919426,Wireless Headphones,Box Damaged,348.00,,headphones.jpg\r\n7002,190199000000,Phone Cable,Overstock,19.99,1,\r\n`,
      'images/front.jpg': PHOTO_A,
      'images/side.jpg': PHOTO_B,
      'images/drill.jpg': PHOTO_C,
      'images/headphones.jpg': PHOTO_A,
    }));
    importId = reviewIdFrom(await upload(zip, 'good.zip'));

    const commit = await owner.form(`${BASE}/import/${importId}/commit`, { confirm: 'yes' });
    assert.equal(commit.status, 303);
    await waitFor(() => jobStatus(importId).status !== 'committing');
    assert.equal(jobStatus(importId).status, 'committed', jobStatus(importId).message);
    assert.match(jobStatus(importId).message, /Imported 2 pallet/);

    const pallet = lot('7001');
    assert.ok(pallet, 'pallet 7001 exists');
    assert.equal(pallet.price_cents, 90000);
    assert.equal(pallet.msrp_cents, 200000);
    assert.equal(pallet.units, 6);
    const gallery = JSON.parse(pallet.gallery_json);
    assert.equal(gallery.length, 2);
    assert.match(pallet.image_url, /^\/uploads\/lots\/[a-f0-9]{32}\.jpg$/);

    const lines = db.prepare('SELECT * FROM manifest_lines WHERE lot_id = ? ORDER BY line_no').all(pallet.id);
    assert.equal(lines.length, 2, 'one row per distinct item on lot 7001 (the phone cable belongs to lot 7002)');
    const drill = lines.find((line) => line.upc === '885911532014');
    assert.equal(drill.quantity, 5);
    assert.match(drill.image_url, /^\/uploads\/lots\/[a-f0-9]{32}\.jpg$/, 'the drill photo is kept with the item');
    assert.equal(lines.find((line) => line.upc === '027242919426').quantity, 1, 'a blank quantity means 1');

    // Every photo has its smaller copies, so pages never have to download the full-size original.
    const id = path.basename(pallet.image_url).slice(0, 32);
    for (const width of [480, 960, 1600]) {
      assert.ok(fs.existsSync(path.join(process.env.UPLOAD_DIR, 'lots', `${id}-w${width}.jpg`)), `copy ${width}`);
    }
    assert.ok(!fs.existsSync(path.join(path.dirname(process.env.UPLOAD_DIR), 'staging', importId)), 'the review folder is removed');
    assert.equal(lot('7002').stock, 1);

    // The new pallet is on the store, with its item list and the price breakdown.
    const shop = await new Client(baseUrl).page('/lots/7001');
    assert.equal(shop.response.status, 200);
    assert.match(shop.html, /Import Test Pallet One/);
    assert.match(shop.html, new RegExp(`/lots/7001/breakdown`));
    const breakdown = await new Client(baseUrl).page('/lots/7001/breakdown');
    assert.equal(breakdown.response.status, 200);
    assert.match(breakdown.html, /How this price is worked out/);
    assert.match(breakdown.html, /DeWalt Drill Kit/);
    assert.match(breakdown.html, /Wireless Headphones/);
    assert.match(breakdown.html, /\$900\.00/);
    assert.match(breakdown.html, /\$2,000\.00/);

    // The download keeps the quantities.
    const csv = await (await new Client(baseUrl).request('/manifests/lots/7001/csv')).text();
    assert.match(csv, /885911532014,DeWalt Drill Kit,Overstock/);
    assert.match(csv, /,5,/);
  });

  it('will not commit the same review twice', async () => {
    const response = await owner.form(`${BASE}/import/${importId}/commit`, { confirm: 'yes' });
    assert.match(await flashOf(owner, response), /cannot be imported any more/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM lots WHERE lot_number = '7001'").get().n, 1);
  });

  it('updates an existing pallet only when the row says action update, and replaces its photos and item list', async () => {
    const existing = lot('7002');
    const oldPhoto = path.join(process.env.UPLOAD_DIR, 'lots', path.basename(existing.image_url));
    assert.ok(fs.existsSync(oldPhoto));

    const zip = await makeZip(folder('upd', {
      'pallets.csv': `${PALLETS_HEADER}\r\n${palletRow({ lotNumber: '7002', action: 'update', title: 'Updated Title For Pallet Two', shortTitle: 'Updated', units: '2', msrp: '600', price: '200', photos: 'photo-b.jpg' })}\r\n`,
      'manifest.csv': `${MANIFEST_HEADER}\r\n7002,111222333444,New Item,Overstock,40.00,2,\r\n`,
      'photo-b.jpg': PHOTO_B,
    }));
    const id = reviewIdFrom(await upload(zip, 'upd.zip'));
    const review = await owner.page(`${BASE}/import/${id}`);
    assert.match(review.html, /replaces existing/);
    await owner.form(`${BASE}/import/${id}/commit`, { confirm: 'yes' });
    await waitFor(() => jobStatus(id).status !== 'committing');
    assert.equal(jobStatus(id).status, 'committed', jobStatus(id).message);

    const updated = lot('7002');
    assert.equal(updated.title, 'Updated Title For Pallet Two');
    assert.equal(updated.price_cents, 20000);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM manifest_lines WHERE lot_id = ?').get(updated.id).n, 1);
    assert.ok(!fs.existsSync(oldPhoto), 'the replaced photo is removed');
  });

  it('refuses to create a pallet whose lot number was taken while the review waited', async () => {
    const zip = await makeZip(folder('race', { 'pallets.csv': `${PALLETS_HEADER}\r\n${palletRow({ lotNumber: '7050', photos: 'front.jpg' })}\r\n`, 'front.jpg': PHOTO_A }));
    const id = reviewIdFrom(await upload(zip, 'race.zip'));
    db.prepare("INSERT INTO lots (lot_number, kind, division_slug, title, short_title, condition_label, condition_tone, condition_group, units, pallets, msrp_cents, price_cents, location_label, image_url, gallery_json) VALUES ('7050','pallet','tools-hardware','Someone else','Other','c','amber','overstock',1,1,100,50,'l','/images/placeholder.svg','[]')").run();
    await owner.form(`${BASE}/import/${id}/commit`, { confirm: 'yes' });
    await waitFor(() => jobStatus(id).status !== 'committing');
    assert.equal(jobStatus(id).status, 'failed');
    assert.match(jobStatus(id).message, /added to the store while this import was waiting/);
    assert.equal(lot('7050').title, 'Someone else', 'the store was not changed');
  });

  it('will not commit a review that has expired, and can discard a review', async () => {
    const zip = await makeZip(folder('old', { 'pallets.csv': `${PALLETS_HEADER}\r\n${palletRow({ lotNumber: '7060', photos: 'front.jpg' })}\r\n`, 'front.jpg': PHOTO_A }));
    const id = reviewIdFrom(await upload(zip, 'old.zip'));
    db.prepare('UPDATE import_jobs SET expires_at = ? WHERE id = ?').run(Date.now() - 1000, id);
    const expired = await owner.page(`${BASE}/import/${id}`);
    assert.match(expired.html, /This review has expired/);
    assert.match(await flashOf(owner, await owner.form(`${BASE}/import/${id}/commit`, { confirm: 'yes' })), /cannot be imported any more/);
    assert.equal(lot('7060'), undefined);

    const other = await makeZip(folder('dis', { 'pallets.csv': `${PALLETS_HEADER}\r\n${palletRow({ lotNumber: '7061', photos: 'front.jpg' })}\r\n`, 'front.jpg': PHOTO_A }));
    const discardId = reviewIdFrom(await upload(other, 'dis.zip'));
    const stagingPath = path.join(path.dirname(process.env.UPLOAD_DIR), 'staging', discardId);
    assert.ok(fs.existsSync(stagingPath));
    await owner.form(`${BASE}/import/${discardId}/discard`, { confirm: 'yes' });
    assert.equal(jobStatus(discardId).status, 'discarded');
    assert.ok(!fs.existsSync(stagingPath), 'the photos of a discarded review are removed');
    assert.equal(lot('7061'), undefined);
  });

  it('keeps the review and gives a clear message when the import is not confirmed', async () => {
    const zip = await makeZip(folder('conf', { 'pallets.csv': `${PALLETS_HEADER}\r\n${palletRow({ lotNumber: '7070', photos: 'front.jpg' })}\r\n`, 'front.jpg': PHOTO_A }));
    const id = reviewIdFrom(await upload(zip, 'conf.zip'));
    assert.match(await flashOf(owner, await owner.form(`${BASE}/import/${id}/commit`, {})), /not confirmed/);
    assert.equal(jobStatus(id).status, 'ready');
    await owner.form(`${BASE}/import/${id}/discard`, { confirm: 'yes' });
  });
});
