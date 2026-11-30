import { pageTitle } from '../config/site.js';
import * as cartService from '../services/cartService.js';

export function page(req, res) {
  res.render('pages/cart', { title: pageTitle(`Wholesale Cart`), pageScript: 'cart', cart: cartService.getCart(req.session) });
}

// ----- JSON API (used by fetch() in public/js) -----

const reply = (req, res, message) => res.json({ ok: true, message, cart: cartService.summarize(req.session) });

export function addItem(req, res) {
  const { lotNumber, quantity } = req.valid.body;
  const lot = cartService.addItem(req.session, lotNumber, quantity);
  reply(req, res, `${lot.badgeLabel} (${lot.price}) added to wholesale invoice.`);
}

export function setQuantity(req, res) {
  cartService.setQuantity(req.session, req.params.lotNumber, req.valid.body.quantity);
  reply(req, res, 'Quantity updated.');
}

export function removeItem(req, res) {
  cartService.removeItem(req.session, req.params.lotNumber);
  reply(req, res, 'Lot removed from your order.');
}

export function summary(req, res) {
  res.json({ ok: true, cart: cartService.summarize(req.session) });
}
