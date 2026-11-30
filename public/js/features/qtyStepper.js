import { on, qs } from '../core/dom.js';

// +/- buttons next to a number input. Fires a normal "change" event so pages can react.
export function initQtyStepper() {
  on(document, 'click', '[data-qty-step]', (event, button) => {
    const input = qs('[data-qty-input]', button.closest('[data-qty-stepper]'));
    const step = Number(button.dataset.qtyStep);
    const min = Number(input.min) || 1;
    const max = Number(input.max) || 99;
    const next = Math.min(max, Math.max(min, (Number(input.value) || min) + step));

    if (String(next) !== input.value) {
      input.value = next;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
}
