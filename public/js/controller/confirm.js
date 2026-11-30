// Every form with data-confirm opens an "Are you sure?" box first. Nothing is sent until the owner confirms.
//   data-confirm="Question"            the message
//   data-confirm-button="Yes, do it"   the confirm button label
//   data-confirm-word="DELETE"         the owner must type this word to enable the confirm button (used for deletes)
// The confirmation travels to the server in a hidden "confirm" field, and the server refuses any change without it.

let dialog;

function build() {
  const overlay = document.createElement('div');
  overlay.className = 'fixed inset-0 z-50 hidden items-center justify-center bg-black/60 p-4';
  overlay.innerHTML = `
    <div class="bg-white rounded-lg shadow-xl max-w-md w-full p-6 space-y-4 border-t-4 border-deal-yellow" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" tabindex="-1" data-panel>
      <h2 id="confirm-title" class="font-headline-sm text-headline-sm text-primary font-bold">Please confirm</h2>
      <p class="font-body-md text-body-md text-on-surface" data-message></p>
      <div class="hidden space-y-1" data-word-row>
        <label class="block font-label-md text-label-md font-semibold" for="confirm-word">Type <strong data-word></strong> to confirm</label>
        <input id="confirm-word" class="w-full px-3 py-2 border border-border-grid rounded focus:border-secondary focus:outline-none" autocomplete="off" spellcheck="false" />
      </div>
      <div class="flex justify-end gap-3 pt-2">
        <button type="button" class="px-5 py-2.5 rounded border border-border-grid font-label-lg text-label-lg font-bold text-primary hover:bg-surface-subtle" data-cancel>Cancel</button>
        <button type="button" class="px-5 py-2.5 rounded bg-primary text-white font-label-lg text-label-lg font-bold hover:bg-primary-container disabled:opacity-40 disabled:cursor-not-allowed" data-ok></button>
      </div>
    </div>`;
  document.body.append(overlay);
  return overlay;
}

function ask(form) {
  dialog ??= build();

  const panel = dialog.querySelector('[data-panel]');
  const word = form.dataset.confirmWord ?? '';
  const ok = dialog.querySelector('[data-ok]');
  const wordRow = dialog.querySelector('[data-word-row]');
  const wordInput = dialog.querySelector('#confirm-word');
  const previous = document.activeElement;

  dialog.querySelector('[data-message]').textContent = form.dataset.confirm;
  ok.textContent = form.dataset.confirmButton || 'Yes, continue';
  ok.className = `${word ? 'bg-error hover:bg-error/90' : 'bg-primary hover:bg-primary-container'} px-5 py-2.5 rounded text-white font-label-lg text-label-lg font-bold disabled:opacity-40 disabled:cursor-not-allowed`;
  wordRow.classList.toggle('hidden', !word);
  dialog.querySelector('[data-word]').textContent = word;
  wordInput.value = '';
  ok.disabled = Boolean(word);

  dialog.classList.remove('hidden');
  dialog.classList.add('flex');
  (word ? wordInput : panel).focus();

  return new Promise((resolve) => {
    const finish = (answer) => {
      dialog.classList.add('hidden');
      dialog.classList.remove('flex');
      dialog.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey, true);
      wordInput.removeEventListener('input', onInput);
      previous?.focus?.();
      resolve(answer ? (word || 'yes') : null);
    };
    const onInput = () => { ok.disabled = wordInput.value !== word; };
    const onClick = (event) => {
      if (event.target === dialog || event.target.closest('[data-cancel]')) finish(false);
      else if (event.target.closest('[data-ok]') && !ok.disabled) finish(true);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') finish(false);
      if (event.key === 'Enter' && event.target === wordInput && !ok.disabled) { event.preventDefault(); finish(true); }
      if (event.key === 'Tab') {
        const items = [...dialog.querySelectorAll('input:not(.hidden), button:not([disabled])')].filter((element) => element.offsetParent !== null);
        const first = items[0];
        const last = items.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };

    wordInput.addEventListener('input', onInput);
    dialog.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey, true);
  });
}

export function initConfirm() {
  document.addEventListener('submit', async (event) => {
    const form = event.target;

    if (!(form instanceof HTMLFormElement) || form.dataset.confirm === undefined || form.dataset.confirmed === 'true') return;

    event.preventDefault();

    // Browser checks (required fields, number formats) come first, so the owner is not asked to confirm a form that cannot be sent.
    if (!form.noValidate && !form.checkValidity()) {
      form.reportValidity();
      return;
    }

    const answer = await ask(form);

    if (!answer) return;

    let field = form.querySelector('input[name="confirm"]');
    if (!field) {
      field = document.createElement('input');
      field.type = 'hidden';
      field.name = 'confirm';
      form.append(field);
    }
    field.value = answer;
    form.dataset.confirmed = 'true';
    form.submit(); // submit() does not fire this event again
  }, true);
}
