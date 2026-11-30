import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Client, registerUser, startServer } from './helpers.js';

let server;
let baseUrl;

before(async () => {
  ({ server, baseUrl } = await startServer());
});

after(() => server.close());

describe('security headers', () => {
  it('sends a strict CSP and hides the framework', async () => {
    const response = await fetch(baseUrl + '/');
    const csp = response.headers.get('content-security-policy');
    assert.match(csp, /script-src 'self'/);
    assert.match(csp, /object-src 'none'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.equal(response.headers.get('x-powered-by'), null);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  });

  it('renders pages with no inline scripts or inline event handlers', async () => {
    const html = await (await fetch(baseUrl + '/')).text();
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/);
    assert.doesNotMatch(html, /\son(click|load|error)=/i);
  });

  it('marks the session cookie HttpOnly and SameSite=Lax', async () => {
    const response = await fetch(baseUrl + '/');
    const cookie = response.headers.getSetCookie().find((line) => line.startsWith('sid='));
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Lax/i);
  });
});

describe('CSRF protection', () => {
  it('rejects state-changing API calls without the token', async () => {
    const client = new Client(baseUrl);
    await client.page('/');
    const response = await client.json('POST', '/api/cart/items', { lotNumber: '4821', quantity: 1 }, { csrf: false });
    assert.equal(response.status, 403);
  });

  it('rejects form posts without the token', async () => {
    const client = new Client(baseUrl);
    await client.page('/reseller-account');
    const response = await client.form('/reseller-account/login', { email: 'a@b.co', password: 'x' }, { csrf: false });
    assert.equal(response.status, 403);
    assert.match(await response.text(), /security token expired/); // a real error page, not a bare string
  });
});

describe('input handling', () => {
  it('escapes script tags typed into the search box', async () => {
    const client = new Client(baseUrl);
    const { html } = await client.page('/pallet-lots?q=' + encodeURIComponent('<script>alert(1)</script>'));
    assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
    assert.match(html, /&lt;script&gt;/);
  });

  it('treats SQL injection text as plain search text', async () => {
    const client = new Client(baseUrl);
    const { response, html } = await client.page('/pallet-lots?q=' + encodeURIComponent("' OR 1=1; DROP TABLE lots; --"));
    assert.equal(response.status, 200);
    assert.match(html, /No lots in stock match/);
    const check = await client.page('/pallet-lots');
    assert.match(check.html, /Showing/);
  });

  it('rejects unknown fields so prices cannot be supplied by the browser', async () => {
    const client = new Client(baseUrl);
    await client.page('/');
    const response = await client.json('POST', '/api/cart/items', { lotNumber: '4821', quantity: 1, price: 1 });
    assert.equal(response.status, 422);
  });

  it('never redirects to another site after sign-in', async () => {
    const client = new Client(baseUrl);
    await registerUser(client, 'redirect@example.com');
    const out = new Client(baseUrl);
    await out.page('/reseller-account');
    const response = await out.form('/reseller-account/login', {
      email: 'redirect@example.com',
      password: 'a-long-test-password',
      returnTo: '//evil.example.com',
    });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), '/reseller-account');
  });
});

describe('accounts', () => {
  it('rejects weak passwords and duplicate emails, and gives one generic login error', async () => {
    const client = new Client(baseUrl);
    await client.page('/reseller-account');
    const weak = await client.form('/reseller-account/register', {
      fullName: 'Weak Pass', businessName: 'Weak LLC', email: 'weak@example.com', phone: '5550102030', password: 'short', confirmPassword: 'short',
    });
    assert.equal(weak.status, 422);

    assert.equal((await registerUser(client, 'dupe@example.com')).status, 302);
    const other = new Client(baseUrl);
    assert.equal((await registerUser(other, 'dupe@example.com')).status, 409);

    const wrongPassword = await other.form('/reseller-account/login', { email: 'dupe@example.com', password: 'wrong-password' });
    const unknownEmail = await other.form('/reseller-account/login', { email: 'nobody@example.com', password: 'wrong-password' });
    assert.equal(wrongPassword.status, 401);
    assert.equal(unknownEmail.status, 401);
    assert.match(await wrongPassword.text(), /Invalid email or password/);
  });

  it('issues a new session id at sign-in (session fixation defence)', async () => {
    const client = new Client(baseUrl);
    await client.page('/reseller-account');
    const before = client.cookies.get('sid');
    await registerUser(client, 'fixation@example.com');
    assert.notEqual(client.cookies.get('sid'), before);
  });

  it('keeps checkout and orders behind sign-in', async () => {
    const client = new Client(baseUrl);
    for (const path of ['/checkout', '/orders/JM-000001']) {
      const response = await client.request(path);
      assert.equal(response.status, 302, path);
      assert.match(response.headers.get('location'), /^\/reseller-account\?returnTo=/);
    }
  });
});
