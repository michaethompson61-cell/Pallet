// Shared Tailwind class strings for forms and buttons (taken from the design's own controls).
// Keeping them here means one edit restyles every page.
export const ui = {
  label: 'block font-label-md text-label-md text-on-surface font-semibold mb-1',
  input: 'w-full px-3 py-2 border border-border-grid rounded text-body-md focus:border-secondary focus:outline-none',
  select: 'w-full px-3 py-2 border border-border-grid rounded text-body-md focus:border-secondary focus:outline-none bg-white',
  fieldError: 'font-body-sm text-body-sm text-error font-semibold mt-1',
  btnGold:
    'inline-flex items-center justify-center gap-2 bg-deal-yellow hover:bg-deal-yellow-soft text-primary font-label-lg text-label-lg font-bold px-6 py-3 rounded transition-colors',
  btnNavy:
    'inline-flex items-center justify-center gap-2 bg-primary hover:bg-primary-container text-white font-label-lg text-label-lg font-bold px-6 py-3 rounded shadow transition-colors',
  btnOutline:
    'inline-flex items-center justify-center gap-2 bg-surface-container-lowest hover:bg-surface-subtle text-primary border border-border-grid font-label-lg text-label-lg font-bold px-6 py-3 rounded transition-colors',
  btnDanger:
    'inline-flex items-center justify-center gap-2 bg-error hover:bg-error/90 text-on-error font-label-lg text-label-lg font-bold px-6 py-3 rounded transition-colors',
  panel: 'bg-surface-container-lowest rounded-lg border border-border-grid shadow-sm',
  chip: 'px-3 py-1.5 rounded bg-surface-container text-on-surface text-label-sm font-semibold hover:bg-surface-container-high transition-colors',
  chipActive: 'px-3 py-1.5 rounded bg-primary text-white text-label-sm font-semibold',
  eyebrow: 'font-label-sm text-label-sm text-secondary font-bold tracking-wider uppercase',

  // Page layout
  page: 'max-w-7xl mx-auto px-6 py-8 w-full',
  pageNarrow: 'max-w-4xl mx-auto px-6 py-8 w-full',
  pageHeader: 'flex flex-col md:flex-row md:items-center justify-between border-b border-border-grid pb-4 mb-8 gap-4',
  mainWithSidebar: 'grid grid-cols-1 lg:grid-cols-3 gap-gutter-desktop items-start',
  twoPanels: 'grid grid-cols-1 lg:grid-cols-2 gap-gutter-desktop items-start',

  // Small repeated pieces
  lotBadge: 'bg-primary text-white text-[10px] font-bold px-2 py-0.5 rounded tracking-wider uppercase',
  downloadLink: 'inline-flex items-center gap-1.5 text-primary hover:text-secondary text-label-md font-bold',
  tableHeadRow: 'border-b border-border-grid text-on-surface-variant font-label-md text-label-md',
  infoCard: 'bg-surface-subtle p-4 rounded border border-border-grid space-y-2',
  infoTitle: 'font-label-lg text-label-lg font-bold text-primary flex items-center gap-2',
  formError: 'p-3 bg-error-container text-on-error-container rounded font-label-md text-label-md font-semibold',
};

export const conditionToneClasses = {
  amber: 'bg-liquidation-bg text-liquidation-amber',
  green: 'bg-savings-green-bg text-savings-green',
  blue: 'bg-secondary/10 text-secondary',
};
