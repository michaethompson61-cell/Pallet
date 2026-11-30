import { pageTitle } from '../config/site.js';
import * as cartService from '../services/cartService.js';
import * as orderService from '../services/orderService.js';
import * as orderEmailService from '../services/orderEmailService.js';
import { accessOptions } from '../services/freightService.js';
import { checkoutSchema, parseForm } from '../validators/schemas.js';
import { HttpError } from '../utils/httpError.js';

const ORDER_NUMBER = /^JM-\d{6}$/;

function renderCheckout(res, status, { cart, values, errors }) {
  res.status(status).render('pages/checkout', { title: pageTitle(`Checkout`), cart, values, errors, accessOptions });
}

export function showCheckout(req, res) {
  const cart = cartService.getCart(req.session);

  if (cart.isEmpty) {
    return res.redirect('/wholesale-cart');
  }

  const locked = cart.freight;
  const values = { deliveryMethod: 'freight', zip: locked?.zip ?? '', access: locked?.access ?? 'commercial', notes: '' };
  renderCheckout(res, 200, { cart, values, errors: {} });
}

export async function placeOrder(req, res) {
  const cart = cartService.getCart(req.session);

  if (cart.isEmpty) {
    req.session.flash = { tone: 'info', message: 'Those pallets sold out or their hold expired. Browse live lots to continue.' };
    return res.redirect('/wholesale-cart');
  }

  const { data, errors } = parseForm(checkoutSchema, req.body);

  if (errors) {
    return renderCheckout(res, 422, { cart, values: req.body ?? {}, errors });
  }

  try {
    const orderNumber = orderService.placeOrder(res.locals.user.id, cart, data);
    cartService.clear(req.session);
    // Persist the emptied cart now: sending the email takes a moment, and a double-click must not find the old cart and order twice.
    await new Promise((resolve, reject) => req.session.save((error) => (error ? reject(error) : resolve())));

    // Email the full order (buyer, lots, photos, delivery, notes, totals) to the wholesale desk and record the attempt.
    // The order is already saved, and this never throws, so a mail problem cannot break checkout.
    await orderEmailService.sendForOrder(orderNumber, 'checkout');

    req.session.flash = { tone: 'success', message: 'Pallets reserved. Jeff\'s wholesale desk will contact you to finalize your invoice.' };
    res.redirect(`/orders/${orderNumber}`);
  } catch (error) {
    if (error instanceof HttpError && error.status === 409) {
      return renderCheckout(res, 409, { cart, values: req.body ?? {}, errors: { _form: error.message } });
    }
    throw error;
  }
}

export function showOrder(req, res, next) {
  const order = ORDER_NUMBER.test(req.params.orderNumber)
    ? orderService.getOrderForUser(res.locals.user.id, req.params.orderNumber)
    : null;

  if (!order) {
    return next();
  }

  res.render('pages/order', { title: pageTitle(`Order ${order.order_number}`), order });
}
