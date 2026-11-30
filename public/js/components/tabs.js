import { qsa } from '../core/dom.js';

// Tabs for the freight / manifest widget. The active and inactive look is copied from the markup
// itself: the first button starts active and the second starts inactive.
export function initTabs(root = document) {
  const buttons = qsa('[data-tab-button]', root);
  const panes = qsa('[data-tab-pane]', root);

  if (buttons.length < 2) return;

  const activeClasses = buttons[0].className;
  const inactiveClasses = buttons[1].className;

  function select(name) {
    buttons.forEach((button) => {
      const isActive = button.dataset.tabButton === name;
      button.className = isActive ? activeClasses : inactiveClasses;
      button.setAttribute('aria-selected', String(isActive));
    });

    panes.forEach((pane) => pane.classList.toggle('hidden', pane.dataset.tabPane !== name));
  }

  buttons.forEach((button) => button.addEventListener('click', () => select(button.dataset.tabButton)));

  const fromHash = location.hash.replace('#', '');
  if (buttons.some((button) => button.dataset.tabButton === fromHash)) {
    select(fromHash);
  }
}
