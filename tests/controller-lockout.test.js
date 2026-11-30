import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Client, startServer } from './helpers.js';

const BASE = `/${process.env.CONTROLLER_PATH}`;
let server;
let baseUrl;

before(async () => { ({ server, baseUrl } = await startServer()); });
after(() => server.close());

describe('password guessing', () => {
  it('locks the connection out after 8 wrong passwords, even for the right password', async () => {
    const attacker = new Client(baseUrl);
    await attacker.page(`${BASE}/login`);

    for (let attempt = 1; attempt <= 8; attempt += 1) {
      const response = await attacker.form(`${BASE}/login`, { password: `guess-${attempt}` });
      assert.equal(response.status, 401, `attempt ${attempt}`);
    }

    const locked = await attacker.form(`${BASE}/login`, { password: process.env.CONTROLLER_PASSWORD });
    assert.equal(locked.status, 429);
    assert.match(await locked.text(), /Try again in 15 minutes/);
    assert.equal((await attacker.request(BASE)).headers.get('location'), `${BASE}/login`, 'still not signed in');
  });
});
