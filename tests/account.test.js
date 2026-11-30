import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Client, db, registerUser, startServer } from './helpers.js';

let server;
let baseUrl;

before(async () => {
  ({ server, baseUrl } = await startServer());
});

after(() => server.close());

const PASSWORD = 'a-long-test-password';

async function signedIn(email) {
  const client = new Client(baseUrl);
  await registerUser(client, email);
  await client.page('/reseller-account/edit');
  return client;
}

const userRow = (email) => db.prepare('SELECT * FROM users WHERE email = ?').get(email);

describe('editing an account', () => {
  it('keeps the edit pages behind sign-in', async () => {
    const guest = new Client(baseUrl);
    await guest.page('/');
    const page = await guest.request('/reseller-account/edit');
    assert.equal(page.status, 302);
    assert.match(page.headers.get('location'), /^\/reseller-account\?returnTo=/);

    for (const path of ['/reseller-account/edit', '/reseller-account/password', '/reseller-account/delete']) {
      const response = await guest.form(path, { password: PASSWORD });
      assert.equal(response.status, 302, path);
      assert.match(response.headers.get('location'), /^\/reseller-account\?returnTo=/);
    }
  });

  it('shows the current details and a link from the dashboard', async () => {
    const client = await signedIn('edit-view@example.com');
    const dashboard = await client.page('/reseller-account');
    assert.match(dashboard.html, /href="\/reseller-account\/edit"/);

    const edit = await client.page('/reseller-account/edit');
    assert.equal(edit.response.status, 200);
    assert.match(edit.html, /value="Test Buyer"/);
    assert.match(edit.html, /value="Test Trading LLC"/);
    assert.match(edit.html, /value="edit-view@example\.com"/);
  });

  it('updates name, business and phone without needing the password', async () => {
    const client = await signedIn('edit-basic@example.com');
    const response = await client.form('/reseller-account/edit', {
      fullName: 'New Name', businessName: 'New Business Inc', email: 'edit-basic@example.com', phone: '(555) 999-8888',
    });
    assert.equal(response.status, 302);
    const row = userRow('edit-basic@example.com');
    assert.deepEqual([row.full_name, row.business_name, row.phone], ['New Name', 'New Business Inc', '(555) 999-8888']);
    assert.match((await client.page('/reseller-account')).html, /New Business Inc/);
  });

  it('validates the details and keeps what was typed', async () => {
    const client = await signedIn('edit-invalid@example.com');
    const response = await client.form('/reseller-account/edit', { fullName: 'X', businessName: 'Okay Business', email: 'not-an-email', phone: 'abc' });
    assert.equal(response.status, 422);
    const html = await response.text();
    assert.match(html, /Enter your full name/);
    assert.match(html, /Enter a valid email address/);
    assert.match(html, /value="Okay Business"/);
    assert.equal(userRow('edit-invalid@example.com').full_name, 'Test Buyer'); // nothing saved
  });

  it('needs the current password to change the email, and refuses an email already in use', async () => {
    await signedIn('taken@example.com');
    const client = await signedIn('edit-email@example.com');
    const base = { fullName: 'Test Buyer', businessName: 'Test Trading LLC', phone: '(555) 010-2030' };

    const noPassword = await client.form('/reseller-account/edit', { ...base, email: 'new-email@example.com' });
    assert.equal(noPassword.status, 403);
    assert.match(await noPassword.text(), /Enter your current password to change your email/);

    const wrong = await client.form('/reseller-account/edit', { ...base, email: 'new-email@example.com', currentPassword: 'wrong-password-123' });
    assert.equal(wrong.status, 403);
    assert.match(await wrong.text(), /Incorrect password/);

    const duplicate = await client.form('/reseller-account/edit', { ...base, email: 'taken@example.com', currentPassword: PASSWORD });
    assert.equal(duplicate.status, 409);
    assert.match(await duplicate.text(), /Another account already uses this email/);

    assert.ok(userRow('edit-email@example.com'), 'still the old email after the failed attempts');

    const ok = await client.form('/reseller-account/edit', { ...base, email: 'New-Email@Example.com', currentPassword: PASSWORD });
    assert.equal(ok.status, 302);
    assert.equal(userRow('edit-email@example.com'), undefined);
    assert.ok(userRow('new-email@example.com'));

    // The new email works for signing in.
    const again = new Client(baseUrl);
    await again.page('/reseller-account');
    assert.equal((await again.form('/reseller-account/login', { email: 'new-email@example.com', password: PASSWORD })).status, 302);
  });
});

describe('changing the password', () => {
  it('checks the current password and the new one, then signs other devices out', async () => {
    const phone = await signedIn('pw@example.com');
    const laptop = new Client(baseUrl);
    await laptop.page('/reseller-account');
    await laptop.form('/reseller-account/login', { email: 'pw@example.com', password: PASSWORD });
    assert.match((await laptop.page('/reseller-account')).html, /Welcome, Test/);

    const wrong = await phone.form('/reseller-account/password', { currentPassword: 'nope-nope-nope', password: 'brand-new-password', confirmPassword: 'brand-new-password' });
    assert.equal(wrong.status, 403);
    assert.match(await wrong.text(), /Incorrect password/);

    const mismatch = await phone.form('/reseller-account/password', { currentPassword: PASSWORD, password: 'brand-new-password', confirmPassword: 'different-password' });
    assert.equal(mismatch.status, 422);
    assert.match(await mismatch.text(), /Passwords do not match/);

    const weak = await phone.form('/reseller-account/password', { currentPassword: PASSWORD, password: 'short', confirmPassword: 'short' });
    assert.equal(weak.status, 422);

    const same = await phone.form('/reseller-account/password', { currentPassword: PASSWORD, password: PASSWORD, confirmPassword: PASSWORD });
    assert.equal(same.status, 422);
    assert.match(await same.text(), /different from your current one/);

    const before = phone.cookies.get('sid');
    const changed = await phone.form('/reseller-account/password', { currentPassword: PASSWORD, password: 'brand-new-password', confirmPassword: 'brand-new-password' });
    assert.equal(changed.status, 302);
    assert.notEqual(phone.cookies.get('sid'), before); // fresh session id

    assert.match((await phone.page('/reseller-account')).html, /Welcome, Test/); // this device stays signed in
    assert.match((await laptop.request('/reseller-account/edit')).headers.get('location') ?? '', /returnTo/); // the other one is out

    const oldLogin = new Client(baseUrl);
    await oldLogin.page('/reseller-account');
    assert.equal((await oldLogin.form('/reseller-account/login', { email: 'pw@example.com', password: PASSWORD })).status, 401);
    assert.equal((await oldLogin.form('/reseller-account/login', { email: 'pw@example.com', password: 'brand-new-password' })).status, 302);
  });
});

describe('deleting an account', () => {
  it('needs the right password and the confirmation box', async () => {
    const client = await signedIn('del-guard@example.com');

    const noBox = await client.form('/reseller-account/delete', { password: PASSWORD });
    assert.equal(noBox.status, 422);
    assert.match(await noBox.text(), /Tick the box/);

    const wrong = await client.form('/reseller-account/delete', { password: 'wrong-password-123', confirm: 'yes' });
    assert.equal(wrong.status, 403);
    assert.match(await wrong.text(), /Incorrect password/);

    assert.ok(userRow('del-guard@example.com'));
    assert.match((await client.page('/reseller-account')).html, /Welcome, Test/);
  });

  it('fully removes an account that has no orders, signs out every device and frees the email', async () => {
    const client = await signedIn('del-clean@example.com');
    const other = new Client(baseUrl);
    await other.page('/reseller-account');
    await other.form('/reseller-account/login', { email: 'del-clean@example.com', password: PASSWORD });
    db.prepare('INSERT OR IGNORE INTO subscribers (email) VALUES (?)').run('del-clean@example.com');

    const response = await client.form('/reseller-account/delete', { password: PASSWORD, confirm: 'yes' });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), '/');

    assert.equal(userRow('del-clean@example.com'), undefined);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM subscribers WHERE email = ?').get('del-clean@example.com').n, 0);

    const home = await client.page('/');
    assert.match(home.html, /Your account has been deleted/);
    assert.match((await client.request('/reseller-account/edit')).headers.get('location') ?? '', /returnTo/);
    assert.match((await other.request('/reseller-account/edit')).headers.get('location') ?? '', /returnTo/);

    const again = new Client(baseUrl);
    assert.equal((await registerUser(again, 'del-clean@example.com')).status, 302); // the email can be used again
  });

  it('keeps past orders but wipes every personal detail when the buyer has orders', async () => {
    const client = await signedIn('del-orders@example.com');
    await client.json('POST', '/api/cart/items', { lotNumber: '4863', quantity: 1 });
    await client.page('/checkout');
    const placed = await client.form('/checkout', { deliveryMethod: 'freight', zip: '29601', access: 'commercial' });
    const orderNumber = placed.headers.get('location').split('/').pop();
    const { id } = userRow('del-orders@example.com');

    assert.match((await client.page('/reseller-account/edit')).html, /You have <strong>1 order<\/strong>/);

    const response = await client.form('/reseller-account/delete', { password: PASSWORD, confirm: 'yes' });
    assert.equal(response.status, 302);

    assert.equal(userRow('del-orders@example.com'), undefined);
    const tombstone = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    assert.equal(tombstone.full_name, 'Deleted account');
    assert.equal(tombstone.business_name, 'Deleted account');
    assert.equal(tombstone.phone, '');
    assert.match(tombstone.email, /^deleted-\d+@deleted\.invalid$/);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM orders WHERE order_number = ?').get(orderNumber).n, 1); // order kept

    // The deleted account can no longer sign in, and the order page is no longer reachable.
    const login = new Client(baseUrl);
    await login.page('/reseller-account');
    assert.equal((await login.form('/reseller-account/login', { email: tombstone.email, password: PASSWORD })).status, 401);
    assert.equal((await client.request(`/orders/${orderNumber}`)).status, 302);
  });
});
