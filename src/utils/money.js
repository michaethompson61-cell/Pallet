const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export const formatMoney = (cents) => usd.format(cents / 100);

// The design truncates (it shows $604.16 for 14500 / 24), so we truncate too.
export const perUnitCents = (totalCents, units) => Math.floor(totalCents / units);

export const savingsPercent = (msrpCents, priceCents) => Math.round((1 - priceCents / msrpCents) * 100);
