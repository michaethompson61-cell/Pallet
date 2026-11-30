// Test helpers: boots the real app on a random port with an in-memory database and a tiny cookie jar.
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = ':memory:';
process.env.SEED_MOCK_DATA = 'true';
process.env.CONTROLLER_PATH = 'test-controllers-room-0123456789abcdef';
process.env.CONTROLLER_PASSWORD = 'test-controller-password-123';
process.env.SESSION_SECRET = 'test-session-secret-test-session-secret-0123';
process.env.UPLOAD_DIR = (await import('node:fs')).mkdtempSync((await import('node:path')).join((await import('node:os')).tmpdir(), 'jeffs-uploads-'));

const { createApp } = await import('../src/app.js');
const { db } = await import('../src/database/index.js');

export { db };

export function startServer() {
  return new Promise((resolve) => {
    const server = createApp().listen(0, () => resolve({ server, baseUrl: `http://127.0.0.1:${server.address().port}` }));
  });
}

export class Client {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookies = new Map();
    this.csrfToken = null;
  }

  async request(path, { method = 'GET', headers = {}, body, redirect = 'manual' } = {}) {
    const cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    const response = await fetch(this.baseUrl + path, { method, headers: { ...headers, ...(cookie ? { cookie } : {}) }, body, redirect });

    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(';');
      const [name, ...rest] = pair.split('=');
      this.cookies.set(name.trim(), rest.join('='));
    }

    return response;
  }

  async page(path) {
    const response = await this.request(path);
    const html = await response.text();
    this.csrfToken = html.match(/name="csrf-token" content="([a-f0-9]+)"/)?.[1] ?? this.csrfToken;
    return { response, html };
  }

  json(method, path, data, { csrf = true } = {}) {
    return this.request(path, {
      method,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(csrf ? { 'X-CSRF-Token': this.csrfToken } : {}) },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
  }

  form(path, fields, { csrf = true } = {}) {
    const body = new URLSearchParams({ ...(csrf ? { _csrf: this.csrfToken } : {}), ...fields });
    return this.request(path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  }
}

export async function registerUser(client, email) {
  await client.page('/reseller-account');
  return client.form('/reseller-account/register', {
    fullName: 'Test Buyer',
    businessName: 'Test Trading LLC',
    email,
    phone: '(555) 010-2030',
    password: 'a-long-test-password',
    confirmPassword: 'a-long-test-password',
  });
}
