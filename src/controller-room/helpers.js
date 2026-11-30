import { imageUrl } from '../utils/media.js';

const CHIPS = {
  green: 'bg-savings-green-bg text-savings-green',
  red: 'bg-error-container text-on-error-container',
  amber: 'bg-liquidation-bg text-liquidation-amber',
  blue: 'bg-secondary/10 text-secondary',
  grey: 'bg-surface-container text-on-surface-variant',
};

const TONES = {
  sent: 'green', failed: 'red', skipped: 'amber',
  reserved: 'amber', invoiced: 'blue', paid: 'green', shipped: 'blue', completed: 'green', cancelled: 'grey',
};

// Used by the Controller's Room templates.
export const viewHelpers = {
  chip: (status) => `inline-block px-2 py-0.5 rounded font-label-sm text-label-sm font-bold uppercase ${CHIPS[TONES[status] ?? 'grey']}`,
  when: (value) => (value ? `${String(value).slice(0, 16)} UTC` : ''),
  // For timestamps stored as milliseconds (the import reviews).
  whenMs: (value) => (value ? `${new Date(Number(value)).toISOString().slice(0, 16).replace('T', ' ')} UTC` : ''),
  thumb: (url) => imageUrl(url, 240),
  plural: (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`,
};
