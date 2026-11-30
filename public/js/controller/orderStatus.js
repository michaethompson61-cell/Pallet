// Offers "put the pallets back on sale" only when the chosen status is "cancelled".
export function initOrderStatus() {
  const form = document.querySelector('[data-status-form]');

  if (!form) return;

  const select = form.querySelector('[data-status-select]');
  const row = form.querySelector('[data-restock-row]');
  const update = () => row.classList.toggle('hidden', select.value !== 'cancelled');

  select.addEventListener('change', update);
  update();
}
