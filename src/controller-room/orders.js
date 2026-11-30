import { db } from '../database/index.js';
import * as emailLogRepository from '../repositories/emailLogRepository.js';
import * as orderEmailService from '../services/orderEmailService.js';
import * as data from './data.js';
import { cleanQuery, go, paging, renderPage } from './render.js';
import { audit } from './security.js';
import { ORDER_STATUSES, parse, statusSchema } from './validators.js';

export function list(req, res) {
  const filters = { q: cleanQuery(req.query.q), status: ORDER_STATUSES.includes(req.query.status) ? req.query.status : '' };
  const { total } = data.listOrders(filters, { limit: 1, offset: 0 });
  const page = paging(req, total);
  const { rows } = data.listOrders(filters, { limit: page.limit, offset: page.offset });

  renderPage(res, 'orders/list', { section: 'orders', title: "Orders | Controller's Room", rows, filters, statuses: ORDER_STATUSES, ...page });
}

function loadOrder(req, res) {
  const order = /^JM-\d{6}$/.test(req.params.orderNumber) ? data.getOrder(req.params.orderNumber) : null;

  if (!order) {
    go(req, res, 'error', 'That order was not found.', '/orders');
    return null;
  }

  return order;
}

export function show(req, res) {
  const order = loadOrder(req, res);
  if (!order) return;

  renderPage(res, 'orders/detail', {
    section: 'orders',
    title: `Order ${order.order_number} | Controller's Room`,
    order,
    statuses: ORDER_STATUSES,
    emails: emailLogRepository.forOrder(order.order_number),
    deletedBuyer: order.email ? data.isDeletedUser(order) : true,
  });
}

export function changeStatus(req, res) {
  const order = loadOrder(req, res);
  if (!order) return;

  const { data: parsed, errors } = parse(statusSchema, req.body);

  if (errors) return go(req, res, 'error', errors.status ?? 'Choose a valid status.', `/orders/${order.order_number}`);
  if (order.status === 'cancelled') return go(req, res, 'error', 'A cancelled order cannot be changed. Its pallets were already handled.', `/orders/${order.order_number}`);
  if (parsed.status === order.status) return go(req, res, 'info', `Order ${order.order_number} is already "${order.status}". Nothing changed.`, `/orders/${order.order_number}`);

  let restocked = 0;

  db.transaction(() => {
    data.setOrderStatus(order.id, parsed.status);
    if (parsed.status === 'cancelled' && parsed.restock) restocked = data.restockOrder(order.id);
  })();

  audit(req, 'order-status', `${order.order_number}: ${order.status} to ${parsed.status}${restocked ? `, ${restocked} pallet(s) returned to stock` : ''}`);
  go(req, res, 'success', `Order ${order.order_number} is now "${parsed.status}".${restocked ? ` ${restocked} pallet(s) were returned to stock.` : ''}`, `/orders/${order.order_number}`);
}

export async function resendEmail(req, res) {
  const order = loadOrder(req, res);
  if (!order) return;

  const result = await orderEmailService.sendForOrder(order.order_number, 'resend');
  audit(req, 'order-email-resend', `${order.order_number}: ${result.sent ? 'sent' : result.reason ?? 'not sent'}`);

  if (result.sent) return go(req, res, 'success', `The order email for ${order.order_number} was sent.`, `/orders/${order.order_number}`);
  if (result.reason === 'not-configured') return go(req, res, 'error', 'Not sent: email is not set up yet. Open the Email page and save your SMTP user and password.', `/orders/${order.order_number}`);
  if (result.reason === 'busy') return go(req, res, 'info', 'This order email is already being sent. Check again in a moment.', `/orders/${order.order_number}`);
  go(req, res, 'error', `The email could not be sent. ${result.message ?? ''}`.trim(), `/orders/${order.order_number}`);
}

export function remove(req, res) {
  const order = loadOrder(req, res);
  if (!order) return;

  let restocked = 0;

  db.transaction(() => {
    if (req.body.restock === 'on' && order.status !== 'cancelled') restocked = data.restockOrder(order.id);
    data.deleteOrder(order.id);
  })();

  audit(req, 'order-deleted', `${order.order_number} (${order.items.length} line(s))${restocked ? `, ${restocked} pallet(s) returned to stock` : ''}`);
  go(req, res, 'success', `Order ${order.order_number} was deleted.${restocked ? ` ${restocked} pallet(s) were returned to stock.` : ''}`, '/orders');
}
