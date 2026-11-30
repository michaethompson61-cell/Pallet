import { qs } from '../core/dom.js';

const HIDDEN = ['translate-y-24', 'opacity-0'];
const VISIBLE = ['translate-y-0', 'opacity-100'];
const VISIBLE_FOR_MS = 3500;

let timer;

export function showToast(title, description) {
  const toast = qs('#toast');

  if (!toast) {
    return;
  }

  qs('#toast-title', toast).textContent = title;
  qs('#toast-desc', toast).textContent = description;

  toast.classList.remove(...HIDDEN);
  toast.classList.add(...VISIBLE);

  clearTimeout(timer);
  timer = setTimeout(() => {
    toast.classList.remove(...VISIBLE);
    toast.classList.add(...HIDDEN);
  }, VISIBLE_FOR_MS);
}
