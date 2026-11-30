// Tiny DOM helpers so the feature files stay short and readable.

export const qs = (selector, root = document) => root.querySelector(selector);

export const qsa = (selector, root = document) => [...root.querySelectorAll(selector)];

// Event delegation: one listener on `root` handles every matching element, including ones added later.
export function on(root, eventName, selector, handler) {
  root.addEventListener(eventName, (event) => {
    const target = event.target.closest(selector);

    if (target && root.contains(target)) {
      handler(event, target);
    }
  });
}

export function debounce(callback, delayMs) {
  let timer;

  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => callback(...args), delayMs);
  };
}
