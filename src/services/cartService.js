import * as lotRepository from '../repositories/lotRepository.js';
import { site } from '../config/site.js';
import { HttpError } from '../utils/httpError.js';
import { formatMoney } from '../utils/money.js';
import { presentLot } from './lotPresenter.js';

const holdMs = () => site.reservationMinutes * 60 * 1000;

function ensureCart(session) {
  session.cart ??= { items: [], freight: null };
  return session.cart;
}

// Reads the cart, drops expired holds and sold-out lots, and prices everything from the database.
// Prices are never taken from the browser.
export function getCart(session) {
  const cart = ensureCart(session);
  const now = Date.now();
  const live = cart.items.filter((item) => item.reservedUntil > now);
  const rows = new Map(lotRepository.findManyByLotNumbers(live.map((item) => item.lotNumber)).map((row) => [row.lot_number, row]));

  const lines = [];
  const kept = [];

  for (const item of live) {
    const row = rows.get(item.lotNumber);
    if (!row || row.stock < 1 || row.price_cents < 1) continue;

    const quantity = Math.min(item.quantity, row.stock);
    const lot = presentLot(row);
    kept.push({ ...item, quantity });
    lines.push({
      lot,
      quantity,
      lineTotalCents: row.price_cents * quantity,
      lineTotal: formatMoney(row.price_cents * quantity),
      minutesLeft: Math.max(1, Math.ceil((item.reservedUntil - now) / 60000)),
    });
  }

  cart.items = kept;

  const subtotalCents = lines.reduce((sum, line) => sum + line.lineTotalCents, 0);
  const palletCount = lines.reduce((sum, line) => sum + line.quantity * line.lot.pallets, 0);

  return {
    lines,
    isEmpty: lines.length === 0,
    palletCount,
    subtotalCents,
    subtotal: formatMoney(subtotalCents),
    freight: cart.freight,
    holdMinutes: site.reservationMinutes,
  };
}

export function summarize(session) {
  const { palletCount, subtotal } = getCart(session);
  return { palletCount, subtotal };
}

function priceableLot(lotNumber) {
  const row = lotRepository.findByLotNumber(lotNumber);

  if (!row || row.stock < 1) {
    throw new HttpError(404, `Lot ${lotNumber} is not available.`);
  }

  if (row.price_cents < 1) {
    throw new HttpError(409, `Lot ${lotNumber} has no price yet, so it cannot be ordered. Call for the price.`);
  }

  return row;
}

export function addItem(session, lotNumber, quantity) {
  const row = priceableLot(lotNumber);
  const cart = ensureCart(session);
  const existing = cart.items.find((item) => item.lotNumber === row.lot_number);
  const wanted = (existing?.quantity ?? 0) + quantity;

  if (wanted > row.stock) {
    const message = existing
      ? `Lot ${row.lot_number} is already in your order (${row.stock} available).`
      : `Only ${row.stock} available for lot ${row.lot_number}.`;
    throw new HttpError(409, message);
  }

  const quantityToStore = Math.max(wanted, row.min_order);

  if (existing) {
    existing.quantity = quantityToStore;
    existing.reservedUntil = Date.now() + holdMs();
  } else {
    cart.items.push({ lotNumber: row.lot_number, quantity: quantityToStore, reservedUntil: Date.now() + holdMs() });
  }

  return presentLot(row);
}

export function setQuantity(session, lotNumber, quantity) {
  const row = priceableLot(lotNumber);
  const item = ensureCart(session).items.find((entry) => entry.lotNumber === row.lot_number);

  if (!item) {
    throw new HttpError(404, 'That lot is not in your order.');
  }

  if (quantity > row.stock) {
    throw new HttpError(409, `Only ${row.stock} available for lot ${row.lot_number}.`);
  }

  item.quantity = Math.max(quantity, row.min_order);
  item.reservedUntil = Date.now() + holdMs();
}

export function removeItem(session, lotNumber) {
  const cart = ensureCart(session);
  cart.items = cart.items.filter((item) => item.lotNumber !== lotNumber);
}

export function clear(session) {
  session.cart = { items: [], freight: session.cart?.freight ?? null };
}

export function lockFreight(session, quote) {
  ensureCart(session).freight = { zip: quote.zip, pallets: quote.pallets, access: quote.access };
}

// Quick order pad: all-or-nothing. If any row has a problem, nothing is added, so the buyer can fix the rows and resubmit.
export function addMany(session, rows) {
  const snapshot = structuredClone(ensureCart(session));
  const added = [];
  const problems = [];

  for (const { lotNumber, quantity, row } of rows) {
    try {
      added.push(addItem(session, lotNumber, quantity));
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      problems.push({ row, message: error.message });
    }
  }

  if (problems.length > 0) {
    session.cart = snapshot;
    return { added: [], problems };
  }

  return { added, problems };
}
