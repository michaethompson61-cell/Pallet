import { z } from 'zod';
import { LOT_NUMBER_PATTERN } from '../validators/patterns.js';
import { groupManifest } from '../utils/manifest.js';

// Turns zod's issues into { fieldName: "message" } for the forms.
export function parse(schema, input) {
  const result = schema.safeParse(input ?? {});

  if (result.success) return { data: result.data };

  const errors = {};
  for (const issue of result.error.issues) {
    const field = String(issue.path[0] ?? '_form');
    errors[field] ??= issue.message;
  }
  return { errors };
}

const text = (label, min, max) => z.string().trim().min(min, `${label} is required.`).max(max, `${label} must be ${max} characters or fewer.`);
const flag = z.preprocess((value) => value === 'on' || value === 'yes' || value === 'true' || value === '1', z.boolean());
const whole = (label, min, max) => z.coerce.number({ error: `${label} must be a number.` }).int(`${label} must be a whole number.`).min(min, `${label} must be at least ${min}.`).max(max, `${label} must be ${max.toLocaleString('en-US')} or less.`);

// "$1,490.50" or "1490" -> cents
const dollars = (label) =>
  z
    .string()
    .transform((value) => value.replace(/[$,\s]/g, ''))
    .pipe(z.string().regex(/^\d{1,8}(\.\d{1,2})?$/, `${label} must be an amount like 1490 or 1490.50.`))
    .transform((value) => Math.round(Number(value) * 100))
    .pipe(z.number().min(1, `${label} must be more than $0.`));

// The same rules, but empty is fine and means "not given yet" (stored as 0). Only a filled-in value is checked.
const optionalDollars = (label) =>
  z.string().default('').transform((value, context) => {
    const digits = value.replace(/[$,\s]/g, '');
    if (digits === '') return 0;
    if (!/^\d{1,8}(\.\d{1,2})?$/.test(digits)) {
      context.addIssue({ code: 'custom', message: `${label} must be an amount like 1490 or 1490.50, or left empty.` });
      return z.NEVER;
    }
    const cents = Math.round(Number(digits) * 100);
    if (cents < 1) {
      context.addIssue({ code: 'custom', message: `${label} must be more than $0, or left empty.` });
      return z.NEVER;
    }
    return cents;
  });

const optionalWhole = (label, max) =>
  z.string().default('').transform((value, context) => {
    const digits = value.replace(/[,\s]/g, '');
    if (digits === '') return 0;
    if (!/^\d{1,9}$/.test(digits) || Number(digits) > max) {
      context.addIssue({ code: 'custom', message: `${label} must be a whole number up to ${max.toLocaleString('en-US')}, or left empty.` });
      return z.NEVER;
    }
    return Number(digits);
  });

const optionalText = (label, max) => z.string().trim().max(max, `${label} must be ${max} characters or fewer.`).default('');

// Only the lot number is required here (the pallet form also asks for a photo). Everything else may be filled in later.
export const lotSchema = z
  .object({
    lotNumber: z.string().trim().regex(LOT_NUMBER_PATTERN, 'Lot number: 1-20 letters, digits or dashes (for example 4850 or FTL-7002).'),
    kind: z.enum(['pallet', 'truckload'], 'Choose pallet or truckload.').default('pallet'),
    division: z.string().trim().default(''),
    title: optionalText('Title', 200),
    shortTitle: optionalText('Short title', 80),
    conditionLabel: optionalText('Condition', 60),
    conditionTone: z.enum(['amber', 'green', 'blue'], 'Choose a condition colour.').default('amber'),
    conditionGroup: z.enum(['overstock', 'returns', 'truckload', ''], 'Choose a condition group.').default(''),
    units: optionalWhole('Units', 1_000_000),
    pallets: whole('Pallets', 1, 100).default(1),
    msrp: optionalDollars('MSRP'),
    price: optionalDollars('Price'),
    location: optionalText('Location', 80),
    ribbon: z.string().trim().max(40, 'Ribbon text must be 40 characters or fewer.').default(''),
    isFlash: flag,
    isFeatured: flag,
    stock: whole('Stock', 0, 100_000),
    minOrder: whole('Minimum order', 1, 1000),
    video: z.string().trim().max(500).default(''),
  })
  .superRefine((data, context) => {
    if (data.price > 0 && data.msrp > 0 && data.price > data.msrp) {
      context.addIssue({ code: 'custom', path: ['price'], message: 'The price is higher than the MSRP. Check the two amounts.' });
    }
  });

// One item per row:  UPC | Description | Condition | Unit MSRP | Quantity (quantity is optional and means 1 when empty).
// Rows for the same item are added together.
export function parseManifest(text) {
  const rows = [];
  const errors = [];

  String(text ?? '').split(/\r?\n/).forEach((row, index) => {
    if (row.trim() === '') return;

    const number = index + 1;
    const parts = row.split('|').map((part) => part.trim());

    if (parts.length !== 4 && parts.length !== 5) return errors.push(`Manifest line ${number}: use  UPC | Description | Condition | Unit MSRP | Qty`);

    const [upc, description, condition, msrp, qtyText = ''] = parts;
    const cents = /^\d{1,8}(\.\d{1,2})?$/.test(msrp.replace(/[$,]/g, '')) ? Math.round(Number(msrp.replace(/[$,]/g, '')) * 100) : null;
    const qty = qtyText === '' ? 1 : /^\d{1,5}$/.test(qtyText) ? Number(qtyText) : null;

    if (!/^[A-Za-z0-9-]{4,24}$/.test(upc)) return errors.push(`Manifest line ${number}: the UPC must be 4-24 letters/digits.`);
    if (description.length < 2 || description.length > 200) return errors.push(`Manifest line ${number}: the description must be 2-200 characters.`);
    if (condition.length < 1 || condition.length > 40) return errors.push(`Manifest line ${number}: the condition must be 1-40 characters.`);
    if (cents === null) return errors.push(`Manifest line ${number}: the MSRP must be an amount like 229.00.`);
    if (qty === null || qty < 1 || qty > 10000) return errors.push(`Manifest line ${number}: the quantity must be a whole number from 1 to 10,000.`);

    rows.push({ upc, description, condition, msrpCents: cents, qty });
  });

  const lines = groupManifest(rows).map(({ upc, description, condition, msrpCents, qty }) => ({ upc, description, condition, msrpCents, qty }));
  if (lines.length > 500) errors.push('A manifest can have up to 500 different items.');

  return { lines, errors };
}

export const manifestToText = (lines) =>
  lines.map((line) => `${line.upc} | ${line.description.replaceAll('|', '/')} | ${line.condition} | ${(line.msrp_cents / 100).toFixed(2)} | ${line.qty}`).join('\n');

export const ORDER_STATUSES = ['reserved', 'invoiced', 'paid', 'shipped', 'completed', 'cancelled'];

export const statusSchema = z.object({ status: z.enum(ORDER_STATUSES, 'Choose a valid status.'), restock: flag });

const phone = z.string().trim().regex(/^[0-9+()\-.\s]{7,20}$/, 'Enter a valid phone number.');
const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.')).pipe(z.string().max(254));

export const userSchema = z.object({
  fullName: text('Full name', 2, 100),
  businessName: text('Business name', 2, 120),
  email,
  phone,
  newPassword: z.string().max(128).refine((value) => value === '' || value.length >= 10, 'Use at least 10 characters.').default(''),
});

export const storeSchema = z.object({
  name: text('Store name', 2, 80),
  tagline: text('Tagline', 2, 80),
  addressName: text('Location name', 2, 100),
  street: text('Street', 2, 100),
  city: text('City', 2, 60),
  state: text('State', 2, 30),
  zip: z.string().trim().regex(/^\d{5}$/, 'Zip code must be 5 digits.'),
  phoneDisplay: z.string().trim().regex(/^[0-9+()\-.\s]{7,25}$/, 'Enter a valid phone number.'),
  email,
  reservationMinutes: whole('Hold time', 1, 240),
});

export const mailSchema = z.object({
  notifyTo: email,
  host: z.string().trim().min(3, 'Enter the mail server address (for Gmail: smtp.gmail.com).').max(200).regex(/^[A-Za-z0-9.-]+$/, 'Enter only the server name, like smtp.gmail.com.'),
  port: whole('Port', 1, 65535),
  secure: z.enum(['auto', 'true', 'false']).default('auto'),
  user: z.string().trim().max(254).default(''),
  from: z.string().trim().max(254).refine((value) => value === '' || z.email().safeParse(value).success, 'Enter a valid email address.').default(''),
  password: z.string().max(200).default(''),
  clearPassword: flag,
});

const rate = (label) => z.string().transform((value) => value.replace(/[$,\s]/g, '')).pipe(z.string().regex(/^\d{1,6}(\.\d{1,2})?$/, `${label} must be an amount like 145 or 50.`)).transform(Number);

export const freightSchema = z.object({
  transit: text('Transit time', 2, 60),
  palletLabel: z.array(text('Pallet option name', 2, 80)),
  palletRate: z.array(rate('Pallet rate')),
  accessLabel: z.array(text('Delivery option name', 2, 80)),
  accessFee: z.array(rate('Delivery fee')),
});
