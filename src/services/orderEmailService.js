import fs from 'node:fs/promises';
import path from 'node:path';
import nodemailer from 'nodemailer';
import { env, rootDir } from '../config/env.js';
import { IMAGE_HOSTS } from '../config/security.js';
import { site } from '../config/site.js';
import * as emailLogRepository from '../repositories/emailLogRepository.js';
import * as leaseRepository from '../repositories/leaseRepository.js';
import * as lotRepository from '../repositories/lotRepository.js';
import * as orderRepository from '../repositories/orderRepository.js';
import * as userRepository from '../repositories/userRepository.js';
import { accessOptions } from './freightService.js';
import { presentLot } from './lotPresenter.js';
import { imageUrl } from '../utils/media.js';
import { formatMoney } from '../utils/money.js';

const publicDir = path.join(rootDir, 'public');
const IMAGE_WIDTH = 700;
const IMAGE_TIMEOUT_MS = 5000;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MIME_BY_EXTENSION = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' };
const EMAIL_SAFE_TYPES = new Set(Object.values(MIME_BY_EXTENSION));

let transport = null;
let fakeTransport = null;
const inFlight = new Set();

// Tests inject a fake transport here so no real email is ever sent.
export function setTransportForTests(fake) {
  fakeTransport = fake;
}

// Called whenever the SMTP settings change, so the next email uses the new ones.
export function resetTransport() {
  transport?.close?.();
  transport = null;
}

export const isConfigured = () => fakeTransport !== null || Boolean(env.mail.user && env.mail.pass);

function getTransport() {
  if (fakeTransport) return fakeTransport;

  transport ??= nodemailer.createTransport({
    host: env.mail.host,
    port: env.mail.port,
    secure: env.mail.secure,
    auth: { user: env.mail.user, pass: env.mail.pass },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 20000,
  });
  return transport;
}

const escapeHtml = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

// ---------- Pallet photos ----------

// Returns { cid, filename, content, contentType } to embed the photo in the email, or null if it cannot be loaded.
async function loadPhoto(url) {
  try {
    if (url.startsWith('/')) {
      // Photos uploaded in the Controller's Room live in the upload folder; the built-in ones live in /public.
      // Uploaded photos are sent as their medium-size copy, so an order email stays small and quick to send.
      const uploaded = url.startsWith('/uploads/');
      const address = uploaded ? imageUrl(url, 960) : url;
      const base = uploaded ? env.uploadDir : publicDir;
      const file = path.resolve(base, `.${path.posix.normalize(uploaded ? address.slice('/uploads'.length) : address)}`);
      const contentType = MIME_BY_EXTENSION[path.extname(file).toLowerCase()];

      if (!file.startsWith(base + path.sep) || !contentType) return null;

      return { content: await fs.readFile(file), contentType };
    }

    // Remote photos: only hosts the site already allow-lists, so a bad database value can never make the server fetch arbitrary URLs.
    if (!IMAGE_HOSTS.some((host) => url.startsWith(`${host}/`))) return null;

    const response = await fetch(imageUrl(url, IMAGE_WIDTH), { signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS) });
    const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();

    if (!response.ok || !EMAIL_SAFE_TYPES.has(contentType)) return null;

    const content = Buffer.from(await response.arrayBuffer());
    return content.length > 0 && content.length <= MAX_IMAGE_BYTES ? { content, contentType } : null;
  } catch {
    return null;
  }
}

// One photo per ordered lot. Embedded in the email when possible; otherwise the public link is used as a fallback.
async function collectPhotos(lines) {
  const unique = [...new Map(lines.map((line) => [line.lot.lotNumber, line.lot])).values()];

  const photos = await Promise.all(
    unique.map(async (lot) => {
      const embedded = lot.image ? await loadPhoto(lot.image) : null;

      if (embedded) {
        const extension = Object.keys(MIME_BY_EXTENSION).find((key) => MIME_BY_EXTENSION[key] === embedded.contentType) ?? '.jpg';
        const cid = `lot-${lot.lotNumber.replace(/[^a-zA-Z0-9]/g, '')}@jeffsmegastore`;
        return [lot.lotNumber, { src: `cid:${cid}`, attachment: { cid, filename: `lot-${lot.lotNumber}${extension}`, content: embedded.content, contentType: embedded.contentType, contentDisposition: 'inline' } }];
      }

      const remote = lot.image?.startsWith('https://') && IMAGE_HOSTS.some((host) => lot.image.startsWith(`${host}/`));
      return [lot.lotNumber, { src: remote ? imageUrl(lot.image, IMAGE_WIDTH) : null, attachment: null }];
    }),
  );

  return new Map(photos);
}

// ---------- Message content ----------

const accessLabel = (value) => accessOptions.find((option) => option.value === value)?.label ?? value;

function describe(order, lines) {
  return {
    delivery: `LTL / FTL Freight to zip ${order.freight_zip} (${accessLabel(order.freight_access)}), freight ${order.freight}`,
    placedAt: `${order.created_at} UTC`,
    palletCount: lines.reduce((sum, line) => sum + line.quantity * line.lot.pallets, 0),
  };
}

function buildText(order, customer, lines, info) {
  const items = lines.map((line, index) =>
    [
      `${index + 1}. ${line.lot.badgeLabel} x ${line.quantity}: ${line.lot.title}`,
      `   Condition: ${line.lot.conditionLabel} | Units: ${line.lot.unitsLabel} | Pallets: ${line.lot.pallets} | Location: ${line.lot.location}`,
      `   Price: ${line.lot.price} each | Line total: ${line.lineTotal}`,
    ].join('\n'),
  );

  return [
    `NEW PALLET ORDER ${order.order_number}`,
    `Placed: ${info.placedAt}`,
    '',
    'BUYER',
    `Name: ${customer.full_name}`,
    `Business: ${customer.business_name}`,
    `Email: ${customer.email}`,
    `Phone: ${customer.phone}`,
    '',
    'ORDER',
    ...items,
    '',
    `Total pallets: ${info.palletCount}`,
    `Subtotal: ${order.subtotal}`,
    `Freight: ${order.freight}`,
    `Order total: ${order.total}`,
    '',
    'DELIVERY',
    info.delivery,
    '',
    'NOTES FOR THE WHOLESALE DESK',
    order.notes?.trim() ? order.notes : '(none)',
    '',
    `Reply to this email to contact the buyer directly (${customer.email}).`,
  ].join('\n');
}

function buildHtml(order, customer, lines, info, photos) {
  const e = escapeHtml;
  const cell = 'padding:12px 10px;border-bottom:1px solid #e2e6f0;vertical-align:top;font-size:14px;color:#0b1b3f;';
  const label = 'padding:4px 12px 4px 0;color:#5b6784;font-size:13px;white-space:nowrap;vertical-align:top;';
  const value = 'padding:4px 0;font-size:14px;color:#0b1b3f;font-weight:600;';

  const rows = lines
    .map((line) => {
      const photo = photos.get(line.lot.lotNumber);
      const image = photo?.src
        ? `<img src="${e(photo.src)}" alt="${e(line.lot.shortTitle)}" width="140" style="display:block;width:140px;max-width:140px;height:auto;border-radius:6px;border:1px solid #e2e6f0;" />`
        : '<span style="color:#8a94ab;font-size:12px;">No photo on file</span>';

      return `<tr>
        <td style="${cell}width:150px;">${image}</td>
        <td style="${cell}">
          <div style="font-weight:700;">${e(line.lot.badgeLabel)}</div>
          <div style="margin:2px 0 6px;">${e(line.lot.title)}</div>
          <div style="color:#5b6784;font-size:12px;line-height:18px;">
            Condition: ${e(line.lot.conditionLabel)}<br />
            ${e(line.lot.unitsLabel)} &middot; ${e(line.lot.pallets)} pallet(s) per lot<br />
            Location: ${e(line.lot.location)}
          </div>
        </td>
        <td style="${cell}text-align:center;white-space:nowrap;">${e(line.quantity)}</td>
        <td style="${cell}text-align:right;white-space:nowrap;">${e(line.lot.price)}</td>
        <td style="${cell}text-align:right;white-space:nowrap;font-weight:700;">${e(line.lineTotal)}</td>
      </tr>`;
    })
    .join('');

  const th = 'padding:8px 10px;background:#f1f4fb;color:#5b6784;font-size:12px;text-transform:uppercase;letter-spacing:.04em;';

  return `<!doctype html>
<html><body style="margin:0;padding:0;background:#f4f6fb;font-family:Arial,Helvetica,sans-serif;">
<div style="max-width:760px;margin:0 auto;padding:20px;">
  <div style="background:#001e60;color:#ffffff;padding:18px 22px;border-radius:8px 8px 0 0;">
    <div style="font-size:12px;letter-spacing:.08em;color:#ffc21a;text-transform:uppercase;font-weight:700;">${e(site.name)}</div>
    <div style="font-size:22px;font-weight:700;margin-top:4px;">New Pallet Order ${e(order.order_number)}</div>
    <div style="font-size:13px;color:#c9d3f0;margin-top:2px;">Placed ${e(info.placedAt)} &middot; Status: ${e(order.status)}</div>
  </div>
  <div style="background:#ffffff;padding:22px;border:1px solid #e2e6f0;border-top:0;border-radius:0 0 8px 8px;">

    <h3 style="margin:0 0 8px;font-size:15px;color:#001e60;">Buyer</h3>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin-bottom:20px;">
      <tr><td style="${label}">Name</td><td style="${value}">${e(customer.full_name)}</td></tr>
      <tr><td style="${label}">Business</td><td style="${value}">${e(customer.business_name)}</td></tr>
      <tr><td style="${label}">Email</td><td style="${value}"><a href="mailto:${e(customer.email)}" style="color:#0a4ccf;">${e(customer.email)}</a></td></tr>
      <tr><td style="${label}">Phone</td><td style="${value}">${e(customer.phone)}</td></tr>
    </table>

    <h3 style="margin:0 0 8px;font-size:15px;color:#001e60;">Ordered pallets</h3>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin-bottom:12px;">
      <tr>
        <th style="${th}text-align:left;">Photo</th>
        <th style="${th}text-align:left;">Lot</th>
        <th style="${th}text-align:center;">Qty</th>
        <th style="${th}text-align:right;">Price</th>
        <th style="${th}text-align:right;">Total</th>
      </tr>
      ${rows}
    </table>

    <table role="presentation" cellpadding="0" cellspacing="0" align="right" style="margin-bottom:20px;">
      <tr><td style="${label}">Total pallets</td><td style="${value}text-align:right;">${e(info.palletCount)}</td></tr>
      <tr><td style="${label}">Subtotal</td><td style="${value}text-align:right;">${e(order.subtotal)}</td></tr>
      <tr><td style="${label}">Freight</td><td style="${value}text-align:right;">${e(order.freight)}</td></tr>
      <tr><td style="${label}font-size:15px;color:#001e60;font-weight:700;">Order total</td><td style="${value}text-align:right;font-size:18px;font-weight:800;">${e(order.total)}</td></tr>
    </table>
    <div style="clear:both;"></div>

    <h3 style="margin:0 0 8px;font-size:15px;color:#001e60;">Delivery</h3>
    <p style="margin:0 0 20px;font-size:14px;color:#0b1b3f;">${e(info.delivery)}</p>

    <h3 style="margin:0 0 8px;font-size:15px;color:#001e60;">Notes for the wholesale desk</h3>
    <p style="margin:0 0 20px;font-size:14px;color:#0b1b3f;white-space:pre-wrap;">${e(order.notes?.trim() ? order.notes : '(none)')}</p>

    <p style="margin:0;font-size:12px;color:#5b6784;">Reply to this email to reach the buyer directly at ${e(customer.email)}.</p>
  </div>
</div>
</body></html>`;
}

// ---------- Loading an order from the database ----------

// Builds the same data a checkout would have, from what is saved. A resend is therefore identical to the original.
function loadOrderForEmail(orderNumber) {
  const row = orderRepository.findByNumber(orderNumber);

  if (!row) return null;

  const user = userRepository.findById(row.user_id);
  const customer = user ?? { full_name: 'Deleted account', business_name: 'Deleted account', email: 'unknown', phone: '' };

  const lines = orderRepository.itemsForOrder(row.id).map((item) => {
    const lotRow = item.lot_id ? lotRepository.findById(item.lot_id) : null;
    const lot = lotRow ? presentLot(lotRow) : null;

    return {
      quantity: item.quantity,
      lineTotal: formatMoney(item.unit_price_cents * item.quantity),
      lot: {
        lotNumber: item.lot_number,
        title: item.title, // what the buyer actually ordered (the lot may have been edited or deleted since)
        price: formatMoney(item.unit_price_cents),
        badgeLabel: lot?.badgeLabel ?? `LOT #${item.lot_number}`,
        shortTitle: lot?.shortTitle ?? item.title,
        conditionLabel: lot?.conditionLabel || 'n/a',
        unitsLabel: lot?.unitsLabel || 'n/a',
        pallets: lot?.pallets ?? 1,
        location: lot?.location || 'n/a',
        image: lot?.image ?? null,
      },
    };
  });

  const order = {
    ...row,
    subtotal: formatMoney(row.subtotal_cents),
    freight: formatMoney(row.freight_cents),
    total: formatMoney(row.total_cents),
  };

  return { order, customer, lines };
}

// ---------- Public API ----------

const technicalText = (error) => `${error?.code ? `${error.code}: ` : ''}${error?.message ?? error}`.replace(/\s+/g, ' ').slice(0, 400);

const APP_PASSWORD_HELP =
  "Gmail does not accept the normal account password here. Sign in to that Gmail account, turn on 2-Step Verification, create an App Password at https://myaccount.google.com/apppasswords (16 letters) and enter it in Settings, with the full Gmail address as the sending account.";

// Turns a mail server's technical error into a sentence the owner can act on. Returns null when there is nothing helpful to add.
export function explainMailError(error, host = env.mail.host) {
  const text = `${error?.code ?? ''} ${error?.responseCode ?? ''} ${error?.response ?? ''} ${error?.message ?? ''}`;
  const google = /gmail|google/i.test(host);

  if (error?.code === 'EAUTH' || /\b535\b|5\.7\.8|Invalid login|not accepted|BadCredentials|5\.7\.9|Application-specific password/i.test(text)) {
    return google ? APP_PASSWORD_HELP : 'The mail server refused the user name or password. Check both in Settings.';
  }
  if (/ENOTFOUND|EDNS|getaddrinfo/i.test(text)) return `The mail server name "${host}" could not be found. Check how it is spelled in Settings.`;
  if (/ECONNREFUSED|ETIMEDOUT|ESOCKET|ECONNECTION|ECONNRESET|timeout/i.test(text)) {
    return `Could not reach the mail server (${host}:${env.mail.port}). Check the server name and port in Settings. Some web hosts block outgoing email connections, so ask your host if the port is allowed.`;
  }
  if (/\b5[0-9]{2}\b.*(recipient|mailbox|user unknown|address)/i.test(text)) return 'The mail server refused the receiving address. Check "Send order emails to" in Settings.';
  return null;
}

// What is shown and stored for a failure: the explanation first, then the exact technical message.
const failureText = (error) => {
  const hint = explainMailError(error);
  return (hint ? `${hint} (Technical detail: ${technicalText(error)})` : technicalText(error)).slice(0, 900);
};
const hasRealAddress = (address) => typeof address === 'string' && address.includes('@') && !address.endsWith('@deleted.invalid');

function safeRecord(entry) {
  try {
    emailLogRepository.record(entry);
  } catch (error) {
    console.error('[order-email] could not write the email record', error);
  }
}

// Emails the full order to the wholesale desk and records the attempt (sent, failed or skipped) for the Controller's Room.
// NEVER throws: the order is already saved, so a mail problem must not fail checkout.
// trigger: 'checkout' | 'resend' | 'auto-retry'
export async function sendForOrder(orderNumber, trigger = 'checkout') {
  const to = env.mail.notifyTo;

  if (inFlight.has(orderNumber)) {
    return { sent: false, reason: 'busy' };
  }

  inFlight.add(orderNumber);

  try {
    const data = loadOrderForEmail(orderNumber);

    if (!data) {
      return { sent: false, reason: 'not-found' };
    }

    if (!isConfigured()) {
      console.warn(`[order-email] NOT SENT for ${orderNumber}: email is not set up yet (Controller's Room > Email, or SMTP_USER / SMTP_PASS in .env).`);
      safeRecord({ kind: 'order', trigger, orderNumber, to, status: 'skipped', error: 'Email is not set up yet: no SMTP user and password saved.' });
      return { sent: false, reason: 'not-configured' };
    }

    const { order, customer, lines } = data;
    const from = env.mail.from ?? env.mail.user ?? to;

    try {
      const info = describe(order, lines);
      const photos = await collectPhotos(lines);
      const attachments = [...photos.values()].flatMap((photo) => (photo.attachment ? [photo.attachment] : []));

      const result = await getTransport().sendMail({
        // Mail servers only let an account send as itself, so the buyer is identified by name here and by Reply-To,
        // while the buyer's email address is also printed at the top of the message body.
        from: { name: customer.full_name, address: from },
        ...(hasRealAddress(customer.email) ? { replyTo: { name: customer.full_name, address: customer.email } } : {}),
        to,
        subject: `New Pallet Order ${order.order_number} from ${customer.full_name} (${order.total})`,
        text: buildText(order, customer, lines, info),
        html: buildHtml(order, customer, lines, info, photos),
        attachments,
      });

      const rejected = [...(result.rejected ?? []), ...(result.pending ?? [])];

      if (rejected.length > 0) {
        throw new Error(`The mail server refused the recipient: ${rejected.join(', ')}`);
      }

      console.log(`[order-email] sent ${orderNumber} to ${to} (${result.messageId ?? 'no id'}) [${trigger}]`);
      safeRecord({ kind: 'order', trigger, orderNumber, to, from, status: 'sent', messageId: result.messageId ?? null });
      return { sent: true };
    } catch (error) {
      console.error(`[order-email] FAILED for ${orderNumber} [${trigger}]: ${failureText(error)}`);
      safeRecord({ kind: 'order', trigger, orderNumber, to, from, status: 'failed', error: failureText(error) });
      return { sent: false, reason: 'error', message: failureText(error) };
    }
  } catch (error) {
    console.error(`[order-email] unexpected problem for ${orderNumber}`, error);
    return { sent: false, reason: 'error', message: failureText(error) };
  } finally {
    inFlight.delete(orderNumber);
  }
}

// A small message that proves the whole path works (SMTP login, delivery to the wholesale desk's inbox).
export async function sendTestEmail() {
  const to = env.mail.notifyTo;

  if (!isConfigured()) {
    safeRecord({ kind: 'test', trigger: 'test', to, status: 'skipped', error: 'Email is not set up yet: no SMTP user and password saved.' });
    return { sent: false, message: 'Email is not set up yet. Save the SMTP user and password first.' };
  }

  const from = env.mail.from ?? env.mail.user ?? to;

  try {
    const result = await getTransport().sendMail({
      from: { name: `${site.name} (test)`, address: from },
      to,
      subject: `Test email from the Controller's Room (${new Date().toISOString()})`,
      text: `This is a test message from ${site.name}.\n\nIf you can read it, new-order emails will reach this inbox.`,
    });

    const rejected = [...(result.rejected ?? []), ...(result.pending ?? [])];

    if (rejected.length > 0) {
      throw new Error(`The mail server refused the recipient: ${rejected.join(', ')}`);
    }

    safeRecord({ kind: 'test', trigger: 'test', to, from, status: 'sent', messageId: result.messageId ?? null });
    return { sent: true, message: `Test email sent to ${to}. Check that inbox (and its spam folder).` };
  } catch (error) {
    safeRecord({ kind: 'test', trigger: 'test', to, from, status: 'failed', error: failureText(error) });
    return { sent: false, message: `The test email failed: ${failureText(error)}` };
  }
}

// Logs in to the mail server without sending anything.
export async function verifyConnection() {
  if (!isConfigured()) {
    return { ok: false, message: 'Email is not set up yet. Save the SMTP user and password first.' };
  }

  try {
    await getTransport().verify?.();
    return { ok: true, message: `Connected to ${env.mail.host}:${env.mail.port} and signed in as ${env.mail.user ?? 'the test account'}.` };
  } catch (error) {
    return { ok: false, message: `Could not connect: ${failureText(error)}` };
  }
}

// Sends every recent order that has no successfully delivered email yet. Used by the automatic retry and by the
// "send pending now" button. Returns how many were sent.
export async function retryPending({ trigger = 'auto-retry', minAgeMinutes = 2 } = {}) {
  if (!isConfigured()) {
    return { tried: 0, sent: 0 };
  }

  // Only one server process retries at a time, so an order email is never sent twice when several run.
  if (!leaseRepository.acquire('order-email-retry', 10 * 60 * 1000)) {
    return { tried: 0, sent: 0, busy: true };
  }

  try {
    const waiting = emailLogRepository.ordersWithoutSentEmail({ minAgeMinutes });
    let sent = 0;

    for (const entry of waiting) {
      const result = await sendForOrder(entry.order_number, trigger);
      if (result.sent) sent += 1;
    }

    return { tried: waiting.length, sent };
  } finally {
    leaseRepository.release('order-email-retry');
  }
}

