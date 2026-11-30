import { qsa } from '../core/dom.js';

// Keeps the header cart pill in sync after any cart change.
export function updateCartBadge({ palletCount, subtotal }) {
  qsa('[data-cart-count]').forEach((element) => {
    element.textContent = palletCount;
  });

  qsa('[data-cart-label]').forEach((element) => {
    element.textContent = `${subtotal} (${palletCount} Pallets)`;
  });
}
