// Talks to a REAL SMTP server (a local one) so the whole path is proven: login, delivery, headers, inline photos, failures.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { simpleParser } from 'mailparser';
import { SMTPServer } from 'smtp-server';
import { Client, db, registerUser, startServer } from './helpers.js';

const BASE = `/${process.env.CONTROLLER_PATH}`;
const JPEG = fs.readFileSync(path.join(import.meta.dirname, '../public/images/lots/lot-4821.jpg'));
const inbox = [];
const logins = [];
let smtp;
let smtpPort;
let server;
let baseUrl;
let owner;

before(async () => {
  smtp = new SMTPServer({
    authOptional: false,
    allowInsecureAuth: true,
    disabledCommands: ['STARTTLS'],
    onAuth(auth, session, callback) {
      logins.push([auth.username, auth.password]);
      return auth.username === 'sender@example.com' && auth.password === 'good-app-password' ? callback(null, { user: auth.username }) : callback(new Error('Invalid login: 535 5.7.8 Username and Password not accepted'));
    },
    onRcptTo(address, session, callback) {
      return address.address.endsWith('@invalid.example') ? callback(new Error('550 mailbox unavailable')) : callback();
    },
    onData(stream, session, callback) {
      simpleParser(stream, { skipImageLinks: true }).then((mail) => { inbox.push(mail); callback(); }, callback);
    },
  });
  await new Promise((resolve) => smtp.listen(0, '127.0.0.1', resolve));
  smtpPort = smtp.server.address().port;
  ({ server, baseUrl } = await startServer());

  owner = new Client(baseUrl);
  await owner.page(`${BASE}/login`);
  await owner.form(`${BASE}/login`, { password: process.env.CONTROLLER_PASSWORD });
  await owner.page(BASE);
});

after(() => { server.close(); smtp.close(); });

const saveMail = (fields) => owner.form(`${BASE}/settings/mail`, { notifyTo: 'palletliquidation252@gmail.com', host: '127.0.0.1', port: String(smtpPort), secure: 'false', user: 'sender@example.com', from: '', password: 'good-app-password', confirm: 'yes', ...fields });
const flash = async (response) => (await owner.page(response.headers.get('location'))).html.match(/data-flash>([^<]*)</)?.[1] ?? '';

async function buy(email, lotNumbers) {
  const buyer = new Client(baseUrl);
  await registerUser(buyer, email);
  await buyer.page('/');
  for (const lotNumber of lotNumbers) await buyer.json('POST', '/api/cart/items', { lotNumber, quantity: 1 });
  await buyer.page('/checkout');
  const placed = await buyer.form('/checkout', { deliveryMethod: 'freight', zip: '29601', access: 'liftgate', notes: 'Call before delivery' });
  return placed.headers.get('location').split('/').pop();
}

describe('order emails over a real SMTP connection', () => {
  it('the owner enters the email account in the room, checks the connection and sends a test', async () => {
    assert.equal((await saveMail({})).status, 303);
    assert.match(await flash(await owner.form(`${BASE}/emails/verify`, { confirm: 'yes' })), /Connected to 127\.0\.0\.1/);
    inbox.length = 0;
    assert.match(await flash(await owner.form(`${BASE}/emails/test`, { confirm: 'yes' })), /Test email sent/);
    assert.equal(inbox.length, 1);
    assert.equal(inbox[0].to.text, 'palletliquidation252@gmail.com');
    assert.match(inbox[0].subject, /Test email from the Controller's Room/);
  });

  it('delivers a complete order email to palletliquidation252@gmail.com: buyer, items, photos, totals', async () => {
    inbox.length = 0;
    const orderNumber = await buy('smtp-buyer@example.com', ['4821', '4829']);
    assert.equal(inbox.length, 1, 'one email per order');

    const mail = inbox[0];
    assert.equal(mail.to.text, 'palletliquidation252@gmail.com');
    assert.equal(mail.from.value[0].name, 'Test Buyer');
    assert.equal(mail.from.value[0].address, 'sender@example.com');
    assert.equal(mail.replyTo.value[0].address, 'smtp-buyer@example.com');
    assert.ok(mail.subject.startsWith(`New Pallet Order ${orderNumber} from Test Buyer (`));

    for (const body of [mail.text, mail.html]) {
      for (const expected of ['smtp-buyer@example.com', 'Test Trading LLC', '(555) 010-2030', '4821', '4829', 'Call before delivery', '29601']) assert.ok(body.includes(expected), `missing ${expected}`);
    }
    assert.ok(mail.html.includes('$1,490.00') && mail.html.includes('$890.00'));

    const inline = mail.attachments.filter((file) => file.contentDisposition === 'inline');
    assert.ok(inline.some((file) => file.contentType === 'image/jpeg' && file.content.length === JPEG.length), 'the pallet photo travels inside the email');
    assert.ok(inline.every((file) => mail.html.includes(`cid:${file.cid}`)), 'every photo is shown in the message');

    const record = db.prepare('SELECT * FROM order_emails WHERE order_number = ?').get(orderNumber);
    assert.equal(record.status, 'sent');
    assert.match(record.message_id, /@/);
  });

  it('records the real error when the mail server rejects the login, and recovers once the password is fixed', async () => {
    await saveMail({ password: 'wrong-app-password' });
    const log = console.error; console.error = () => {};
    inbox.length = 0;
    const orderNumber = await buy('smtp-bad@example.com', ['4834']);
    console.error = log;

    assert.equal(inbox.length, 0);
    const failed = db.prepare('SELECT * FROM order_emails WHERE order_number = ?').get(orderNumber);
    assert.equal(failed.status, 'failed');
    assert.match(failed.error, /EAUTH|Invalid login/);
    assert.match((await owner.page(`${BASE}/orders/${orderNumber}`)).html, /Invalid login/);
    assert.match(await flash(await owner.form(`${BASE}/emails/verify`, { confirm: 'yes' })), /Could not connect: .*Invalid login/);
    assert.match((await owner.page(BASE)).html, /still without a delivered email/);

    await saveMail({ password: 'good-app-password' });
    const sendNow = await owner.form(`${BASE}/emails/send-pending`, { confirm: 'yes' });
    assert.match(await flash(sendNow), /waiting order email\(s\) were sent/);
    assert.equal(inbox.length, 1);
    assert.ok(inbox[0].subject.includes(orderNumber));
    assert.deepEqual(db.prepare('SELECT status FROM order_emails WHERE order_number = ? ORDER BY id').all(orderNumber).map((row) => row.status), ['failed', 'sent']);
  });

  it('records a refused recipient as a failure instead of pretending it was sent', async () => {
    await saveMail({ notifyTo: 'nobody@invalid.example' });
    const log = console.error; console.error = () => {};
    const orderNumber = await buy('smtp-refused@example.com', ['4837']);
    console.error = log;
    const record = db.prepare('SELECT * FROM order_emails WHERE order_number = ?').get(orderNumber);
    assert.equal(record.status, 'failed');
    assert.match(record.error, /550|refused|unavailable/);
    await saveMail({});
  });

  it('reports a server that cannot be reached', async () => {
    await saveMail({ port: '1' });
    assert.match(await flash(await owner.form(`${BASE}/emails/verify`, { confirm: 'yes' })), /Could not connect/);
    await saveMail({});
  });

  it('never sends the old account\'s password to a new account, and says what to do', async () => {
    const response = await saveMail({ user: 'other-account@example.com', password: '' });
    assert.equal(response.status, 422, 'the form is shown again with an explanation');
    assert.match(await response.text(), /changed the sending account, so type the password for this new account/);
    assert.ok(!logins.some(([user]) => user === 'other-account@example.com'), 'nothing was sent to the mail server for it');
    assert.equal(db.prepare("SELECT json_extract(value, '$.user') AS u FROM settings WHERE key = 'mail'").get().u, 'sender@example.com', 'the saved settings did not change');
  });

  it('checks the login straight after saving, and explains a rejected one in plain words', async () => {
    const wrong = await saveMail({ password: 'wrong-app-password' });
    const rejected = await flash(wrong);
    assert.match(rejected, /saved, but the login was REJECTED/);
    assert.match(rejected, /refused the user name or password/);
    assert.match(rejected, /Technical detail: EAUTH/);

    const right = await saveMail({ password: 'good-app-password' });
    assert.match(await flash(right), /saved and the login works/);
  });

  it('removes the spaces Google puts in an App Password, but only for Google mail servers', async () => {
    const settings = await import('../src/services/settingsService.js');
    assert.equal(settings.cleanPassword('abcd efgh ijkl mnop', 'smtp.gmail.com'), 'abcdefghijklmnop');
    assert.equal(settings.cleanPassword('abcd efgh\tijkl mnop', 'SMTP.GMAIL.COM'), 'abcdefghijklmnop');
    assert.equal(settings.cleanPassword('pass with spaces', 'smtp.example.com'), 'pass with spaces', 'other providers keep their password exactly');
  });

  it('explains the usual mail errors', async () => {
    const { explainMailError } = await import('../src/services/orderEmailService.js');
    const gmail = explainMailError({ code: 'EAUTH', message: 'Invalid login: 535-5.7.8 Username and Password not accepted' }, 'smtp.gmail.com');
    assert.match(gmail, /App Password/);
    assert.match(gmail, /apppasswords/);
    assert.match(explainMailError({ code: 'EAUTH', message: 'x' }, 'smtp.example.com'), /user name or password/);
    assert.match(explainMailError({ code: 'EAUTH', response: '534-5.7.9 Application-specific password required' }, 'smtp.gmail.com'), /App Password/);
    assert.match(explainMailError({ code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND smtp.gmial.com' }, 'smtp.gmial.com'), /could not be found/);
    assert.match(explainMailError({ code: 'ETIMEDOUT', message: 'Connection timeout' }, 'smtp.gmail.com'), /Could not reach the mail server/);
    assert.equal(explainMailError(new Error('something unrelated'), 'smtp.gmail.com'), null);
  });
});
