import { qsa } from '../core/dom.js';

function setOpen(toggle, menu, isOpen) {
  menu.hidden = !isOpen;
  toggle.setAttribute('aria-expanded', String(isOpen));
}

// Buttons with data-dropdown-toggle="menu-id" open and close the menu with that id.
export function initDropdowns() {
  document.addEventListener('click', (event) => {
    const toggle = event.target.closest('[data-dropdown-toggle]');

    qsa('[data-dropdown-toggle]').forEach((button) => {
      const menu = document.getElementById(button.dataset.dropdownToggle);
      const isTarget = button === toggle;
      setOpen(button, menu, isTarget ? menu.hidden : false);
    });
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;

    qsa('[data-dropdown-toggle]').forEach((button) => {
      setOpen(button, document.getElementById(button.dataset.dropdownToggle), false);
    });
  });
}
