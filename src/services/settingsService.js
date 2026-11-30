import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { site } from '../config/site.js';
import { freightRates } from '../data/index.js';
import * as settingsRepository from '../repositories/settingsRepository.js';
import { resetTransport } from './orderEmailService.js';

// Everything here is changed live from the Controller's Room. Saved values override the built-in defaults and .env.
const mailDefaults = { ...env.mail };

// ---------- Encrypted SMTP password (so the database never holds it in plain text) ----------

const key = () => crypto.scryptSync(env.SESSION_SECRET, 'jeffs-mega-store/settings', 32);

function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), body.toString('base64')].join(':');
}

function decrypt(stored) {
  try {
    const [version, iv, tag, body] = stored.split(':');
    if (version !== 'v1') return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return null; // SESSION_SECRET changed or data damaged: treated as "no password saved"
  }
}

// ---------- Store details ----------

const STORE_FIELDS = ['name', 'tagline', 'addressName', 'street', 'city', 'state', 'zip', 'phoneDisplay', 'email', 'reservationMinutes'];

function applyStore(values) {
  for (const field of STORE_FIELDS) {
    if (values[field] !== undefined) site[field] = values[field];
  }

  const digits = site.phoneDisplay.replace(/\D/g, '');
  const national = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  site.phoneHref = `tel:+${national.length === 10 ? `1${national}` : digits}`;
  site.phoneShort = national.length === 10 ? `(${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6)}` : site.phoneDisplay;
  site.addressLine = `${site.street}, ${site.city}, ${site.state} ${site.zip}`;
}

export const getStore = () => Object.fromEntries(STORE_FIELDS.map((field) => [field, site[field]]));

export function saveStore(values) {
  const clean = Object.fromEntries(STORE_FIELDS.map((field) => [field, values[field]]));
  settingsRepository.set('store', clean);
  applyStore(clean);
}

// ---------- Order email (SMTP) ----------

function applyMail(saved) {
  const merged = { ...mailDefaults };

  if (saved) {
    const password = saved.passwordEnc ? decrypt(saved.passwordEnc) : null;
    const port = saved.port ?? mailDefaults.port;

    Object.assign(merged, {
      notifyTo: saved.notifyTo ?? mailDefaults.notifyTo,
      host: saved.host ?? mailDefaults.host,
      port,
      secure: saved.secure === 'true' ? true : saved.secure === 'false' ? false : port === 465,
      user: saved.user !== undefined ? saved.user || null : mailDefaults.user,
      pass: saved.passwordEnc !== undefined ? password : mailDefaults.pass,
      from: saved.from || saved.user || mailDefaults.from,
    });
  }

  Object.assign(env.mail, merged);
  resetTransport();
}

export function getMail() {
  const saved = settingsRepository.get('mail');

  return {
    notifyTo: env.mail.notifyTo,
    host: env.mail.host,
    port: env.mail.port,
    secure: saved?.secure ?? 'auto',
    user: env.mail.user ?? '',
    from: saved?.from ?? '',
    hasPassword: Boolean(env.mail.pass),
    passwordLength: env.mail.pass ? env.mail.pass.length : 0,
    isGoogle: isGoogleHost(env.mail.host),
    source: saved ? 'the Controller\'s Room' : env.mail.user ? 'the .env file' : 'nowhere yet',
    configured: Boolean(env.mail.user && env.mail.pass),
  };
}

const isGoogleHost = (host) => /(^|\.)(gmail|googlemail|google)\.com$/i.test(host);

// Google shows an App Password in groups ("abcd efgh ijkl mnop"); the spaces are not part of it.
export const cleanPassword = (password, host) => (isGoogleHost(host) ? password.replace(/\s+/g, '') : password);

// True when the sending account is being changed. A saved password belongs to ONE account, so it must not carry over.
export const accountChanged = (user) => (user || '') !== (env.mail.user || '');

// `password`: empty keeps the saved one (only while the sending account is the same), a string replaces it. `clearPassword` removes it.
export function saveMail({ notifyTo, host, port, secure, user, from, password, clearPassword }) {
  const saved = settingsRepository.get('mail') ?? {};
  const next = { notifyTo, host, port, secure, user, from };
  password = cleanPassword(password ?? '', host);

  if (clearPassword) {
    next.passwordEnc = '';
  } else if (password) {
    next.passwordEnc = encrypt(password);
  } else if (saved.passwordEnc !== undefined) {
    next.passwordEnc = saved.passwordEnc;
  } else if (env.mail.pass) {
    next.passwordEnc = encrypt(env.mail.pass); // keep working with the password that came from .env
  }

  settingsRepository.set('mail', next);
  applyMail(next);
}

// ---------- Freight rates ----------

function applyFreight(saved) {
  if (!saved) return;

  if (typeof saved.transit === 'string' && saved.transit) freightRates.transit = saved.transit;

  for (const option of freightRates.palletOptions) {
    const match = saved.palletOptions?.find((entry) => entry.value === option.value);
    if (match) Object.assign(option, { label: match.label, rate: match.rate });
  }

  for (const option of freightRates.accessOptions) {
    const match = saved.accessOptions?.find((entry) => entry.value === option.value);
    if (match) Object.assign(option, { label: match.label, fee: match.fee });
  }
}

export const getFreight = () => structuredClone({ transit: freightRates.transit, palletOptions: freightRates.palletOptions, accessOptions: freightRates.accessOptions });

export function saveFreight(values) {
  settingsRepository.set('freight', values);
  applyFreight(values);
}

// ---------- Start-up ----------

const savedStore = settingsRepository.get('store');
if (savedStore) applyStore(savedStore);
applyMail(settingsRepository.get('mail'));
applyFreight(settingsRepository.get('freight'));
