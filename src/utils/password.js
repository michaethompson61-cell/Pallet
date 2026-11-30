import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);

// OWASP-listed scrypt cost: N=2^15, r=8, p=3. Parameters are stored with each hash so they can be raised later.
const COST = { N: 32768, r: 8, p: 3 };
const KEY_LENGTH = 64;
const MAX_MEMORY = 64 * 1024 * 1024;

const derive = (password, salt, { N, r, p }) =>
  scrypt(password, salt, KEY_LENGTH, { N, r, p, maxmem: MAX_MEMORY });

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await derive(password, salt, COST);
  return ['scrypt', COST.N, COST.r, COST.p, salt.toString('hex'), key.toString('hex')].join('$');
}

export async function verifyPassword(password, stored) {
  const [scheme, N, r, p, saltHex, keyHex] = stored.split('$');

  if (scheme !== 'scrypt') {
    return false;
  }

  const expected = Buffer.from(keyHex, 'hex');
  const actual = await derive(password, Buffer.from(saltHex, 'hex'), { N: Number(N), r: Number(r), p: Number(p) });
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}
