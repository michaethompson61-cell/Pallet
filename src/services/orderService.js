import { db } from '../database/index.js';
import * as lotRepository from '../repositories/lotRepository.js';
import * as orderRepository from '../repositories/orderRepository.js';
import { HttpError } from '../utils/httpError.js';
import { formatMoney } from '../utils/money.js';
import { bracketForPalletCount, quote } from './freightService.js';

// Reserves the pallets and records the order in ONE transaction: either everything happens or nothing does.
export function placeOrder(userId, cart, details) {
  if (cart.isEmpty) {
    throw new HttpError(400, 'Your order is empty.');
  }

  let freight = { cents: 0, zip: null, access: null };

  if (details.deliveryMethod === 'freight') {
    const rate = quote({ zip: details.zip, pallets: bracketForPalletCount(cart.palletCount), access: details.access });
    freight = { cents: rate.cents, zip: details.zip, access: details.access };
  }

  const place = db.transaction(() => {
    for (const line of cart.lines) {
      const result = lotRepository.decreaseStock(line.lot.id, line.quantity);

      if (result.changes === 0) {
        throw new HttpError(409, `Lot ${line.lot.lotNumber} was just reserved by another buyer. Remove it to continue.`);
      }
    }

    const orderId = orderRepository.insertOrder({
      orderNumber: `pending-${crypto.randomUUID()}`,
      userId,
      deliveryMethod: details.deliveryMethod,
      freightZip: freight.zip,
      freightAccess: freight.access,
      freightCents: freight.cents,
      subtotalCents: cart.subtotalCents,
      totalCents: cart.subtotalCents + freight.cents,
      notes: details.notes,
    });

    for (const line of cart.lines) {
      orderRepository.insertItem({
        orderId,
        lotId: line.lot.id,
        lotNumber: line.lot.lotNumber,
        title: line.lot.title,
        unitPriceCents: line.lot.priceCents,
        quantity: line.quantity,
      });
    }

    const orderNumber = `JM-${String(orderId).padStart(6, '0')}`;
    orderRepository.setOrderNumber(orderId, orderNumber);
    return orderNumber;
  });

  return place();
}

export function getOrderForUser(userId, orderNumber) {
  const order = orderRepository.findForUser(userId, orderNumber);

  if (!order) {
    return null;
  }

  return {
    ...order,
    subtotal: formatMoney(order.subtotal_cents),
    freight: formatMoney(order.freight_cents),
    total: formatMoney(order.total_cents),
    items: orderRepository.itemsForOrder(order.id).map((item) => ({
      ...item,
      unitPrice: formatMoney(item.unit_price_cents),
      lineTotal: formatMoney(item.unit_price_cents * item.quantity),
    })),
  };
}

export function countOrdersForUser(userId) {
  return orderRepository.countForUser(userId);
}

export function listOrdersForUser(userId) {
  return orderRepository.listForUser(userId).map((order) => ({ ...order, total: formatMoney(order.total_cents) }));
}
