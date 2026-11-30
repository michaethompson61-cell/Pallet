import { env } from '../config/env.js';
import * as emailLogRepository from '../repositories/emailLogRepository.js';
import * as orderEmailService from '../services/orderEmailService.js';
import * as settingsService from '../services/settingsService.js';
import { go, paging, renderPage } from './render.js';
import { audit } from './security.js';

export function health() {
  return {
    configured: orderEmailService.isConfigured(),
    mail: settingsService.getMail(),
    totals: emailLogRepository.totals(),
    waiting: emailLogRepository.ordersWithoutSentEmail({ days: 365, maxFailures: 1_000_000 }),
    lastSent: emailLogRepository.lastSent(),
  };
}

export function show(req, res) {
  const filters = {
    status: ['sent', 'failed', 'skipped'].includes(req.query.status) ? req.query.status : '',
    kind: ['order', 'test'].includes(req.query.kind) ? req.query.kind : '',
  };
  const page = paging(req, emailLogRepository.count(filters));

  renderPage(res, 'emails', {
    section: 'emails',
    title: "Emails | Controller's Room",
    filters,
    rows: emailLogRepository.list(filters, { limit: page.limit, offset: page.offset }),
    health: health(),
    ...page,
  });
}

export async function sendTest(req, res) {
  const result = await orderEmailService.sendTestEmail();
  audit(req, 'email-test', result.sent ? 'sent' : 'failed');
  go(req, res, result.sent ? 'success' : 'error', result.message, '/emails');
}

export async function verify(req, res) {
  const result = await orderEmailService.verifyConnection();
  audit(req, 'email-verify', result.ok ? 'ok' : 'failed');
  go(req, res, result.ok ? 'success' : 'error', result.message, '/emails');
}

// Sends every order that still has no delivered email (for example orders placed before email was set up).
export async function sendPending(req, res) {
  if (!orderEmailService.isConfigured()) {
    return go(req, res, 'error', 'Email is not set up yet. Save the SMTP user and password first.', '/emails');
  }

  const result = await orderEmailService.retryPending({ trigger: 'resend', minAgeMinutes: 0 });
  audit(req, 'email-send-pending', `${result.sent} of ${result.tried} sent`);

  if (result.tried === 0) return go(req, res, 'info', 'Every recent order already has a delivered email. Nothing to send.', '/emails');
  go(req, res, result.sent === result.tried ? 'success' : 'error', `${result.sent} of ${result.tried} waiting order email(s) were sent to ${env.mail.notifyTo}.`, '/emails');
}
