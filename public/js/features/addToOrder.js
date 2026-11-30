import { showToast } from '../components/toast.js';
import { on, qs } from '../core/dom.js';
import { api } from '../core/http.js';
import { updateCartBadge } from './cartBadge.js';

function quantityFor(button) {
  const selector = button.dataset.quantityInput;
  const input = selector ? qs(selector) : null;
  return input ? Number(input.value) || 1 : 1;
}

// Any button with [data-add-to-order] and [data-lot-number] adds that lot to the cart without a page reload.
export function initAddToOrder() {
  on(document, 'click', '[data-add-to-order]', async (event, button) => {
    button.disabled = true;

    try {
      const result = await api.post('/api/cart/items', { lotNumber: button.dataset.lotNumber, quantity: quantityFor(button) });
      updateCartBadge(result.cart);
      showToast('Pallet Reserved', result.message);
    } catch (error) {
      showToast('Could not add lot', error.message);
    } finally {
      button.disabled = false;
    }
  });
}
