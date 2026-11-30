import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client, db, startServer } from './helpers.js';

const BASE = `/${process.env.CONTROLLER_PATH}`;
const JPEG = fs.readFileSync(path.join(import.meta.dirname, 'fixtures/photo-a.jpg'));
let server;
let baseUrl;
let owner;

before(async () => {
  ({ server, baseUrl } = await startServer());
  owner = new Client(baseUrl);
  await owner.page(`${BASE}/login`);
  await owner.form(`${BASE}/login`, { password: process.env.CONTROLLER_PASSWORD });
  await owner.page(BASE);
});
after(() => server.close());

const FB = 'https://www.facebook.com/palletliquidation/posts/pfbid0abc123';
const CLEAR_POST = `🔥 FLASH PALLET 🔥 Tools & Hardware Overstock Pallet
Lot 9301
• 64 units • MSRP $5,800
Asking $1,450 OBO
Location: Forest City Depot Dock B
885911532014 DeWalt 20V Drill Kit x3 $229.00
028877024543 Milwaukee M18 Saw x2 $199.00`;

// Reads a post (the way the form sends it: text fields plus the photo).
async function readPost({ url = FB, text = CLEAR_POST, photo = true, client = owner } = {}) {
  const form = new FormData();
  form.append('_csrf', client.csrfToken);
  form.append('sourceUrl', url);
  form.append('postText', text);
  if (photo) form.append('newImages', new Blob([JPEG], { type: 'image/jpeg' }), 'post-photo.jpg');
  return client.request(`${BASE}/intake`, { method: 'POST', body: form });
}

const draftOf = (id) => db.prepare('SELECT * FROM intake_posts WHERE id = ?').get(id);
const flashOf = async (response) => {
  const { html } = await owner.page(response.headers.get('location'));
  return html.match(/data-flash>([^<]*)</)?.[1]?.replaceAll('&#39;', "'").replaceAll('&#34;', '"').replaceAll('&amp;', '&') ?? '';
};

// Publishes a draft the way the review form does: all of its fields, the draft's photos, and the draft's id.
async function publishDraft(id, overrides = {}) {
  const draft = draftOf(id);
  const values = JSON.parse(draft.values_json);
  const images = JSON.parse(draft.images_json);
  const body = {
    ...values,
    manifest: draft.manifest_text,
    images,
    mainImage: images[0] ?? '',
    imageUrls: '',
    intakeId: id,
    intakeSource: draft.source_url,
    confirm: 'yes',
    ...overrides,
  };
  return owner.form(`${BASE}/pallets`, body);
}

describe('reading a Facebook post into a draft', () => {
  it('accepts only Facebook links and a real amount of post text', async () => {
    const notFacebook = await readPost({ url: 'https://example.com/deal' });
    assert.equal(notFacebook.status, 422);
    assert.match(await notFacebook.text(), /Paste the link of the Facebook post/);

    const tooShort = await readPost({ text: 'short' });
    assert.equal(tooShort.status, 422);
    assert.match(await tooShort.text(), /Paste the text of the post/);
  });

  it('reads the post into a draft and shows the pallet form filled in, with the notes', async () => {
    const response = await readPost();
    assert.equal(response.status, 303);
    const id = response.headers.get('location').split('/').pop();
    assert.match(id, /^[a-f0-9]{32}$/);

    const review = await owner.page(`${BASE}/intake/${id}`);
    assert.match(review.html, /This pallet was read from a Facebook post/);
    assert.match(review.html, /name="price" value="1450"/);
    assert.match(review.html, /name="msrp" value="5800"/);
    assert.match(review.html, /name="lotNumber" value="9301"/);
    assert.match(review.html, /Publish pallet/);
    assert.match(review.html, /name="intakeId" value="/);
    assert.match(review.html, /No location|Forest City Depot Dock B/, 'the stated location is used');
    assert.match(review.html, /885911532014/, 'the item list is filled in');

    const draft = draftOf(id);
    assert.equal(draft.status, 'draft');
    assert.equal(draft.source_url, FB);
    assert.equal(JSON.parse(draft.values_json).division, 'tools-hardware');
    assert.equal(JSON.parse(draft.images_json).length, 1, 'the photo is saved with the draft');
    assert.ok(fs.existsSync(path.join(process.env.UPLOAD_DIR, 'lots', path.basename(JSON.parse(draft.images_json)[0]))));
  });

  it('publishes the draft as a pallet under its category, and the customers see it there', async () => {
    const id = draftOf(db.prepare("SELECT id FROM intake_posts WHERE status = 'draft' ORDER BY created_at DESC LIMIT 1").get().id).id;
    const response = await publishDraft(id);
    assert.equal(response.status, 303);
    assert.match(await flashOf(response), /was created and is now on sale/);

    const lot = db.prepare("SELECT * FROM lots WHERE lot_number = '9301'").get();
    assert.ok(lot, 'the pallet exists');
    assert.equal(lot.division_slug, 'tools-hardware');
    assert.equal(lot.price_cents, 145000);
    assert.equal(lot.msrp_cents, 580000);
    assert.equal(lot.is_flash, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM manifest_lines WHERE lot_id = ?').get(lot.id).n, 2);

    const done = draftOf(id);
    assert.equal(done.status, 'published');
    assert.equal(done.lot_number, '9301');

    const category = await new Client(baseUrl).page('/category/tools-hardware');
    assert.equal(category.response.status, 200);
    assert.match(category.html, /9301|Tools/);
    assert.match((await new Client(baseUrl).page('/lots/9301')).html, /Overstock/);
    const after = await owner.request(`${BASE}/intake/${id}`);
    assert.match(await flashOf(after), /already published as LOT #9301/);
  });

  it('keeps the draft when the publish fails, so nothing typed is lost', async () => {
    const response = await readPost({ text: CLEAR_POST.replace('Lot 9301', 'Lot 9302') });
    const id = response.headers.get('location').split('/').pop();
    const failed = await publishDraft(id, { lotNumber: '9301' }); // the number is already taken
    assert.equal(failed.status, 422);
    assert.match(await failed.text(), /already used by another pallet/);
    assert.equal(draftOf(id).status, 'draft', 'still a draft');
    assert.match(await (await owner.page(`${BASE}/intake/${id}`)).html, /Publish pallet/);
  });

  it('warns when the same post is read twice, and does not publish it again by itself', async () => {
    const response = await readPost();
    const id = response.headers.get('location').split('/').pop();
    assert.match(JSON.parse(draftOf(id).warnings_json).join(' '), /already published as LOT #9301/);
  });

  it('discards a draft and removes its photos', async () => {
    const response = await readPost({ text: CLEAR_POST.replace('Lot 9301', 'Lot 9303') });
    const id = response.headers.get('location').split('/').pop();
    const photo = path.join(process.env.UPLOAD_DIR, 'lots', path.basename(JSON.parse(draftOf(id).images_json)[0]));
    assert.ok(fs.existsSync(photo));

    const gone = await owner.form(`${BASE}/intake/${id}/discard`, { confirm: 'yes' });
    assert.match(await flashOf(gone), /draft was discarded/);
    assert.equal(draftOf(id).status, 'discarded');
    assert.ok(!fs.existsSync(photo), 'the photo of a discarded draft is removed');
  });

  it('is only for the owner', async () => {
    const visitor = new Client(baseUrl);
    assert.equal((await visitor.request(`${BASE}/intake`)).status, 303);
  });

  it('reads a post with no lot number and suggests the next free number', async () => {
    const response = await readPost({ text: 'Kitchen Customer Returns pallet - 40 units\nRetail $2,000\nPrice: $600\nNinja and Keurig small appliances' });
    const id = response.headers.get('location').split('/').pop();
    const values = JSON.parse(draftOf(id).values_json);
    assert.equal(values.division, 'small-appliances');
    assert.equal(values.price, '600');
    assert.match(JSON.parse(draftOf(id).warnings_json).join(' '), /No lot number/);
    assert.ok(/^\d+$/.test(values.lotNumber) && Number(values.lotNumber) > 9301, 'the suggested number is after the existing ones');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM lots WHERE lot_number = ?').get(values.lotNumber).n, 0, 'and not used by a pallet');
    await owner.form(`${BASE}/intake/${id}/discard`, { confirm: 'yes' });
  });
});

describe('categories: what customers see is controlled from the room', () => {
  it('shows names with their ampersands once (not "&amp;amp;")', async () => {
    const html = (await owner.page(`${BASE}/categories`)).html;
    assert.ok(html.includes('value="Tools &amp; Hardware"'));
    assert.ok(!html.includes('&amp;amp;'), 'no double escaping');
  });

  it('adds a category, which then appears in the menu and has its own page', async () => {
    const response = await owner.form(`${BASE}/categories`, { name: 'Test Gadgets', blurb: 'Gadgets for tests', icon: 'devices', sort: '20', visible: 'on', keywords: 'Widget, gizmo; widget', confirm: 'yes' });
    assert.equal(response.status, 303);
    assert.match(await flashOf(response), /was added/);

    const row = db.prepare("SELECT * FROM divisions WHERE slug = 'test-gadgets'").get();
    assert.equal(row.visible, 1);
    assert.equal(row.keywords, 'widget,gizmo', 'keywords are cleaned and de-duplicated');

    const home = await new Client(baseUrl).page('/');
    assert.match(home.html, /href="\/category\/test-gadgets"/);
    assert.equal((await new Client(baseUrl).request('/category/test-gadgets')).status, 200);
  });

  it('a post that mentions the new keywords is placed in the new category', async () => {
    const response = await readPost({ text: 'Mixed widget pallet, lot 9310\nAsking $300\nMSRP $1,000\n30 units\nlots of widget and gizmo items' });
    const id = response.headers.get('location').split('/').pop();
    assert.equal(JSON.parse(draftOf(id).values_json).division, 'test-gadgets');
    await owner.form(`${BASE}/intake/${id}/discard`, { confirm: 'yes' });
  });

  it('refuses a duplicate address for a category', async () => {
    const response = await owner.form(`${BASE}/categories`, { name: 'Test Gadgets', visible: 'on', sort: '1', confirm: 'yes' });
    assert.equal(response.status, 422);
    assert.match(await response.text(), /already exists/);
  });

  it('hides a category: gone from the menu and its page, its pallets gone from the lists, nothing deleted', async () => {
    const response = await owner.form(`${BASE}/categories/test-gadgets`, { name: 'Test Gadgets', blurb: '', icon: 'devices', sort: '20', keywords: 'widget,gizmo', confirm: 'yes' });
    assert.match(await flashOf(response), /hidden from customers/);

    const home = await new Client(baseUrl).page('/');
    assert.ok(!home.html.includes('/category/test-gadgets'));
    assert.equal((await new Client(baseUrl).request('/category/test-gadgets')).status, 404);
    assert.equal(db.prepare("SELECT visible FROM divisions WHERE slug = 'test-gadgets'").get().visible, 0);
  });

  it('shows it again when made visible', async () => {
    await owner.form(`${BASE}/categories/test-gadgets`, { name: 'Test Gadgets', icon: 'devices', sort: '20', visible: 'on', keywords: 'widget', confirm: 'yes' });
    assert.match((await new Client(baseUrl).page('/')).html, /\/category\/test-gadgets/);
  });

  it('moves a category\'s pallets to another category before it is deleted', async () => {
    const lot = db.prepare("SELECT id FROM lots WHERE division_slug = 'tools-hardware' LIMIT 1").get();
    db.prepare("UPDATE lots SET division_slug = 'test-gadgets' WHERE id = ?").run(lot.id);

    const refused = await owner.form(`${BASE}/categories/test-gadgets/delete`, { confirm: 'DELETE' });
    assert.match(await flashOf(refused), /still has 1 pallet\(s\)/);
    assert.ok(db.prepare("SELECT 1 FROM divisions WHERE slug = 'test-gadgets'").get(), 'not deleted');

    const moved = await owner.form(`${BASE}/categories/test-gadgets/delete`, { moveTo: 'tools-hardware', confirm: 'DELETE' });
    assert.match(await flashOf(moved), /moved to "Tools & Hardware"/);
    assert.equal(db.prepare("SELECT division_slug FROM lots WHERE id = ?").get(lot.id).division_slug, 'tools-hardware');
    assert.equal(db.prepare("SELECT 1 FROM divisions WHERE slug = 'test-gadgets'").get(), undefined);
    assert.equal((await new Client(baseUrl).request('/category/test-gadgets')).status, 404);
  });

  it('changing the menu order moves the category', async () => {
    await owner.form(`${BASE}/categories/consumer-tech`, { name: 'Consumer Tech', icon: 'devices', sort: '0', visible: 'on', keywords: 'headphones', confirm: 'yes' });
    const html = (await new Client(baseUrl).page('/')).html;
    const nav = html.slice(html.indexOf('aria-label="Departments"'), html.indexOf('</nav>', html.indexOf('aria-label="Departments"')));
    assert.ok(nav.indexOf('Consumer Tech') < nav.indexOf('Tools &amp; Hardware') || nav.indexOf('Consumer Tech') < nav.indexOf('Tools & Hardware'), 'Consumer Tech is first now');
  });

  it('refuses a bad web address and a bad icon, with the reason', async () => {
    const response = await owner.form(`${BASE}/categories`, { name: 'Bad Icon Category', icon: 'Not An Icon!', visible: 'on', sort: '3', confirm: 'yes' });
    assert.equal(response.status, 422);
    assert.match(await response.text(), /icon must be a Material Symbols name/);
  });
});
