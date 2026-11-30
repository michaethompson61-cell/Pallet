import * as auditRepository from '../repositories/auditRepository.js';
import * as data from './data.js';
import { health } from './emails.js';
import { go, paging, renderPage } from './render.js';
import { audit } from './security.js';

export function dashboard(req, res) {
  renderPage(res, 'dashboard', { section: 'dashboard', title: "Dashboard | Controller's Room", stats: data.dashboard(), recent: data.recentOrders(), health: health(), activity: auditRepository.list({ limit: 6, offset: 0 }) });
}

export function activity(req, res) {
  const page = paging(req, auditRepository.count());
  renderPage(res, 'activity', { section: 'activity', title: "Activity | Controller's Room", rows: auditRepository.list({ limit: page.limit, offset: page.offset }), ...page });
}

export function subscribers(req, res) {
  const page = paging(req, data.listSubscribers({ limit: 1, offset: 0 }).total);
  renderPage(res, 'subscribers', { section: 'subscribers', title: "Subscribers | Controller's Room", ...data.listSubscribers({ limit: page.limit, offset: page.offset }), ...page });
}

const csvCell = (value) => `"${String(value).replaceAll('"', '""').replace(/^([=+\-@])/, "'$1")}"`;

export function subscribersCsv(req, res) {
  const rows = data.allSubscribers();
  audit(req, 'subscribers-exported', `${rows.length} address(es)`);
  res.type('text/csv').attachment('subscribers.csv').send(['email,subscribed_at', ...rows.map((row) => `${csvCell(row.email)},${csvCell(row.created_at)}`)].join('\r\n'));
}

export function removeSubscriber(req, res) {
  const id = Number(req.params.id);
  data.deleteSubscriber(id);
  audit(req, 'subscriber-deleted', `#${id}`);
  go(req, res, 'success', 'The subscriber was removed.', '/subscribers');
}
