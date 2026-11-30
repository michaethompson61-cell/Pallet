import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client, db, startServer } from './helpers.js';

const { SqliteSessionStore } = await import('../src/repositories/sessionStore.js');
const leaseRepository = await import('../src/repositories/leaseRepository.js');
const security = await import('../src/controller-room/security.js');
const uploads = await import('../src/controller-room/uploads.js');
const importService = await import('../src/controller-room/importService.js');
const { imageUrl } = await import('../src/utils/media.js');
const { env } = await import('../src/config/env.js');

const JPEG = fs.readFileSync(path.join(import.meta.dirname, 'fixtures/photo-a.jpg'));
let server;
let baseUrl;

before(async () => { ({ server, baseUrl } = await startServer()); });
after(() => server.close());

describe('sessions', () => {
  it('a returning visit only moves the expiry forward and never rewrites the stored data', () => {
    const store = new SqliteSessionStore();
    const sid = 'touch-test-session-0000000000000001';
    const now = Date.now();
    const data = { cart: { lines: [{ lotNumber: '4821', quantity: 1 }] }, cookie: { expires: new Date(now + 60 * 60 * 1000).toISOString() } };
    store.set(sid, data, () => {});
    const before = db.prepare('SELECT data, expires_at FROM sessions WHERE sid = ?').get(sid);

    // A small extension (under 15 minutes) writes nothing.
    store.touch(sid, { ...data, cookie: { expires: new Date(now + 65 * 60 * 1000).toISOString() } }, () => {});
    assert.equal(db.prepare('SELECT expires_at FROM sessions WHERE sid = ?').get(sid).expires_at, before.expires_at);

    // A large extension moves the expiry, and the cart is untouched.
    const later = new Date(now + 5 * 60 * 60 * 1000).getTime();
    store.touch(sid, { ...data, cart: { lines: [] }, cookie: { expires: new Date(later).toISOString() } }, () => {});
    const after = db.prepare('SELECT data, expires_at FROM sessions WHERE sid = ?').get(sid);
    assert.ok(after.expires_at > before.expires_at);
    assert.equal(after.data, before.data, 'the data is not rewritten by a touch');
    store.destroy(sid, () => {});
  });

  it('the statement cache hands back the same compiled statement for the same SQL', () => {
    assert.equal(db.prepare('SELECT 1 AS one'), db.prepare('SELECT 1 AS one'));
    assert.equal(db.prepare('SELECT 1 AS one').get().one, 1);
  });
});

describe('scheduled work runs once', () => {
  it('only one holder of a lease at a time, and a lease can be taken once it has expired or been released', () => {
    const name = `test-lease-${Date.now()}`;
    assert.equal(leaseRepository.acquire(name, 60_000), true);
    assert.equal(leaseRepository.acquire(name, 60_000), true, 'the same process can renew its own lease');

    db.prepare("UPDATE leases SET owner = 'someone-else' WHERE name = ?").run(name);
    assert.equal(leaseRepository.acquire(name, 60_000), false, 'another process holds it');

    db.prepare('UPDATE leases SET expires_at = ? WHERE name = ?').run(Date.now() - 1000, name);
    assert.equal(leaseRepository.acquire(name, 60_000), true, 'an expired lease can be taken');

    leaseRepository.release(name);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM leases WHERE name = ?').get(name).n, 0);
  });
});

describe('sign-in protection is shared through the database', () => {
  it('counts wrong passwords per address and clears them', () => {
    const ip = '203.0.113.77';
    security.clearFailures(ip);
    for (let attempt = 0; attempt < 7; attempt += 1) security.recordFailure(ip);
    assert.equal(security.isLockedOut(ip), false);
    security.recordFailure(ip);
    assert.equal(security.isLockedOut(ip), true, 'the 8th wrong password locks the address');
    assert.equal(db.prepare('SELECT count FROM login_failures WHERE ip = ?').get(ip).count, 8, 'the count is in the database, so every process sees it');
    security.clearFailures(ip);
    assert.equal(security.isLockedOut(ip), false);
  });

  it('starts counting again after the 15-minute window', () => {
    const ip = '203.0.113.78';
    db.prepare('INSERT INTO login_failures (ip, count, since) VALUES (?, 8, ?)').run(ip, Date.now() - 16 * 60 * 1000);
    assert.equal(security.isLockedOut(ip), false, 'an old lockout has expired');
    security.recordFailure(ip);
    assert.equal(db.prepare('SELECT count FROM login_failures WHERE ip = ?').get(ip).count, 1);
    security.clearFailures(ip);
  });
});

describe('photos: smaller copies', () => {
  it('makes the smaller copies for a photo uploaded before they existed, and the store then uses them', async () => {
    const id = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const folder = path.join(process.env.UPLOAD_DIR, 'lots');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, `${id}.jpg`), JPEG);
    const url = `/uploads/lots/${id}.jpg`;

    assert.equal(imageUrl(url, 400), url, 'before the copies exist, the original is used');
    await uploads.backfillVariants();
    for (const width of [480, 960, 1600]) assert.ok(fs.existsSync(path.join(folder, `${id}-w${width}.jpg`)));

    assert.equal(imageUrl(url, 400), `/uploads/lots/${id}-w480.jpg`);
    assert.equal(imageUrl(url, 900), `/uploads/lots/${id}-w960.jpg`);
    assert.equal(imageUrl(url, 1200), `/uploads/lots/${id}-w1600.jpg`);
    assert.equal(imageUrl(url, 4000), url, 'bigger than every copy: the original');
    assert.equal(imageUrl('https://images.pexels.com/photos/1/x.jpg', 400), 'https://images.pexels.com/photos/1/x.jpg?auto=compress&cs=tinysrgb&w=400');
  });

  it('removes all the copies of a photo that nothing uses', async () => {
    const id = 'cccccccccccccccccccccccccccccccc';
    const folder = path.join(process.env.UPLOAD_DIR, 'lots');
    fs.writeFileSync(path.join(folder, `${id}.jpg`), JPEG);
    for (const width of [480, 960, 1600]) fs.writeFileSync(path.join(folder, `${id}-w${width}.jpg`), JPEG);
    uploads.removeUnusedUploads([`/uploads/lots/${id}.jpg`]);
    assert.deepEqual(fs.readdirSync(folder).filter((name) => name.startsWith(id)), []);
  });

  it('refuses a file that is not a real picture, even with a picture name', async () => {
    assert.equal(await uploads.saveImage(Buffer.from('GIF89a but the rest is not an image at all, just text padding'.padEnd(300, '.'))), null);
    assert.equal(await uploads.saveImage(Buffer.from('plain text file that is long enough to pass the size check'.padEnd(200, ' '))), null);
  });
});

describe('import reviews clean up after themselves', () => {
  it('removes a review that expired without being imported, and its photos', async () => {
    const id = 'dddddddddddddddddddddddddddddddd';
    const staging = path.join(env.stagingDir, id);
    fs.mkdirSync(path.join(staging, 'photos'), { recursive: true });
    fs.writeFileSync(path.join(staging, 'photos', '0.jpg'), JPEG);
    db.prepare("INSERT INTO import_jobs (id, status, file_name, summary_json, plan_json, created_at, expires_at) VALUES (?, 'ready', 'old.zip', '{}', '{\"pallets\":[],\"errors\":[],\"warnings\":[]}', ?, ?)").run(id, Date.now() - 3 * 60 * 60 * 1000, Date.now() - 60 * 60 * 1000);
    await importService.sweepImports();
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM import_jobs WHERE id = ?').get(id).n, 0);
    assert.ok(!fs.existsSync(staging));
  });

  it('marks an import that was interrupted by a restart as failed, and tells the owner to upload again', async () => {
    const id = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
    db.prepare("INSERT INTO import_jobs (id, status, file_name, summary_json, created_at, expires_at) VALUES (?, 'committing', 'stuck.zip', '{}', ?, ?)").run(id, Date.now() - 60 * 60 * 1000, Date.now() + 1000);
    await importService.sweepImports();
    const row = db.prepare('SELECT status, message FROM import_jobs WHERE id = ?').get(id);
    assert.equal(row.status, 'failed');
    assert.match(row.message, /interrupted/);
  });
});

describe('the pallet breakdown page', () => {
  it('does not exist for an unknown lot', async () => {
    assert.equal((await new Client(baseUrl).request('/lots/999999/breakdown')).status, 404);
    assert.equal((await new Client(baseUrl).request('/lots/not-a-lot/breakdown')).status, 404);
  });

  it('says so plainly for a pallet with no item list, and still shows its price', async () => {
    db.prepare("INSERT INTO lots (lot_number, kind, division_slug, title, short_title, condition_label, condition_tone, condition_group, units, pallets, msrp_cents, price_cents, location_label, image_url, gallery_json) VALUES ('8900','pallet','tools-hardware','No List Pallet','No List','Grade B','amber','overstock',10,1,50000,20000,'Dock Z','/images/placeholder.svg','[\"/images/placeholder.svg\"]')").run();
    const page = await new Client(baseUrl).page('/lots/8900/breakdown');
    assert.equal(page.response.status, 200);
    assert.match(page.html, /does not have an itemized manifest yet/);
    assert.match(page.html, /\$200\.00/);
  });
});
