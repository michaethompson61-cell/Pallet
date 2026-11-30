import { qsa } from '../core/dom.js';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

let activeModal = null;
let previouslyFocused = null;

export function openModal(modal) {
  previouslyFocused = document.activeElement;
  activeModal = modal;
  modal.classList.remove('hidden');
  modal.classList.add('flex');
  document.body.classList.add('overflow-hidden');
  modal.querySelector('[data-modal-panel]')?.focus();
}

export function closeModal() {
  if (!activeModal) {
    return;
  }

  activeModal.classList.add('hidden');
  activeModal.classList.remove('flex');
  document.body.classList.remove('overflow-hidden');
  previouslyFocused?.focus?.();
  activeModal = null;
}

// Closes on Escape, on a backdrop click, or on any [data-modal-close] button. Tab stays inside the dialog.
export function initModals() {
  document.addEventListener('keydown', (event) => {
    if (!activeModal) return;

    if (event.key === 'Escape') {
      closeModal();
      return;
    }

    if (event.key === 'Tab') {
      const focusable = qsa(FOCUSABLE, activeModal);
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  document.addEventListener('click', (event) => {
    if (!activeModal) return;

    if (event.target === activeModal || event.target.closest('[data-modal-close]')) {
      closeModal();
    }
  });
}
