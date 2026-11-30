// Tick several rows (or every row that matches the filter) and delete them in one go.
// The row checkboxes sit in the table and belong to the form above it through their form="bulk-form" attribute.
export function initBulk() {
  const form = document.querySelector('[data-bulk]');

  if (!form) return;

  const label = form.dataset.label;
  const total = Number(form.dataset.total);
  const pageCount = Number(form.dataset.pageCount);
  const rows = [...document.querySelectorAll('[data-bulk-row]:not(:disabled)')];
  const all = document.querySelector('[data-bulk-all]');
  const scope = form.querySelector('[data-bulk-scope]');
  const status = form.querySelector('[data-bulk-status]');
  const matching = form.querySelector('[data-bulk-all-matching]');
  const submit = form.querySelector('[data-bulk-submit]');
  const plural = (count) => `${count} ${label}${count === 1 ? '' : 's'}`;

  const update = () => {
    const ticked = rows.filter((row) => row.checked).length;
    const everything = scope.value === 'all';
    const count = everything ? total : ticked;

    if (all) {
      all.checked = ticked > 0 && ticked === rows.length;
      all.indeterminate = ticked > 0 && ticked < rows.length;
    }

    // Offer "select all that match" once the whole page is ticked and there are more on other pages.
    matching.classList.toggle('hidden', everything || ticked !== rows.length || total <= pageCount || rows.length === 0);
    status.textContent = everything ? `All ${plural(total)} that match are selected.` : ticked ? `${plural(ticked)} selected.` : 'Tick rows to delete several at once.';
    submit.disabled = count === 0;
    submit.textContent = count ? `Delete ${plural(count)}` : 'Delete selected';
    form.dataset.confirm = `Permanently delete ${count === 1 ? 'this' : 'these'} ${plural(count)}? This cannot be undone.`;
  };

  const untickAll = () => { scope.value = ''; update(); };

  all?.addEventListener('change', () => {
    rows.forEach((row) => { row.checked = all.checked; });
    scope.value = '';
    update();
  });
  rows.forEach((row) => row.addEventListener('change', untickAll));
  matching.addEventListener('click', () => { scope.value = 'all'; update(); });

  // A tick box in the table must not be sent by the delete forms of single rows; only this form uses them.
  update();
}
