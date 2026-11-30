import { showToast } from '../components/toast.js';
import { on } from '../core/dom.js';
import { api } from '../core/http.js';
import { updateCartBadge } from '../features/cartBadge.js';
import { swapRegion } from '../features/swapRegion.js';

const REGION = '[data-cart-region]';

async function change(request) {
  try {
    updateCartBadge((await request()).cart);
  } catch (error) {
    showToast('Could not update order', error.message);
  }

  // Success or failure, show the cart exactly as the server now has it.
  await swapRegion('/wholesale-cart', REGION, { push: false });
}

on(document, 'change', '[data-qty-input]', (event, input) => {
  const lotNumber = input.closest('[data-qty-stepper]').dataset.lotNumber;
  change(() => api.patch(`/api/cart/items/${encodeURIComponent(lotNumber)}`, { quantity: Number(input.value) }));
});

on(document, 'click', '[data-remove-lot]', (event, button) => {
  change(() => api.delete(`/api/cart/items/${encodeURIComponent(button.dataset.removeLot)}`));
});
