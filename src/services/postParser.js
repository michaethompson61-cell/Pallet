// Reads the text of a pallet post (for example one copied from a Facebook post) and works out the pallet details.
// It never guesses silently: anything it cannot find, or is unsure about, is listed in `warnings` and left for the owner to check.
// Pure function: no database, no network.

const money = (value) => String(value).replace(/[$,\s]/g, '');
const MONEY = /\$\s?(\d[\d,]*(?:\.\d{1,2})?)/g;
const MSRP_WORDS = /(msrp|retail|value|valued|regular|reg\.?|original|orig\.?|list price)/i;
const PRICE_WORDS = /(price|asking|ask|sale|selling|now|our|wholesale|buy|only|obo|cost|pallet price)/i;
const LOT_NUMBER = /^[A-Za-z0-9][A-Za-z0-9-]{1,19}$/;

const CONDITIONS = [
  { test: /truckload|53\s?ft|full truck|trailer|semi\b/i, label: 'Truckload', group: 'truckload', tone: 'blue' },
  { test: /shelf\s?pull/i, label: 'Shelf Pull', group: 'overstock', tone: 'amber' },
  { test: /box\s?damaged/i, label: 'Box Damaged', group: 'returns', tone: 'amber' },
  { test: /customer\s?returns?|\breturns?\b/i, label: 'Customer Returns', group: 'returns', tone: 'amber' },
  { test: /grade\s?a\b/i, label: 'Grade A Overstock', group: 'overstock', tone: 'green' },
  { test: /grade\s?b\b/i, label: 'Grade B Overstock', group: 'overstock', tone: 'amber' },
  { test: /overstock|new\b|brand new/i, label: 'Overstock', group: 'overstock', tone: 'green' },
];

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Words are matched whole, so "tool" does not match "toolbox" inside another word.
const countKeyword = (text, keyword) => (keyword ? [...text.matchAll(new RegExp(`(^|[^a-z0-9])${escapeRegex(keyword)}(?=$|[^a-z0-9])`, 'gi'))].length : 0);

function findPrices(text) {
  const found = [];
  for (const match of text.matchAll(MONEY)) {
    const before = text.slice(Math.max(0, match.index - 28), match.index).toLowerCase();
    const next = before.slice(-12);
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 14).toLowerCase();
    const isMsrp = MSRP_WORDS.test(next) || MSRP_WORDS.test(after.slice(0, 10));
    found.push({ value: money(match[1]), isMsrp, labelled: PRICE_WORDS.test(before.slice(-18)) });
  }
  return found;
}

export function parsePost({ text, categories = [], nextLotNumber, defaultLocation = 'Forest City Depot' }) {
  const warnings = [];
  const body = String(text ?? '').replace(/\r/g, '').trim();
  const lines = body.split('\n').map((line) => line.trim()).filter(Boolean);
  const flat = lines.join(' ');
  const lower = flat.toLowerCase();

  // ----- Lot number -----
  const lotMatch = /\blot\s*(?:#|no\.?|number)?\s*[:\-]?\s*([A-Za-z0-9][A-Za-z0-9-]{1,19})\b/i.exec(flat);
  const lotNumber = lotMatch && LOT_NUMBER.test(lotMatch[1]) && /\d/.test(lotMatch[1]) ? lotMatch[1].toUpperCase() : '';
  if (!lotNumber) warnings.push(`No lot number in the post, so the next free number (${nextLotNumber}) is suggested.`);

  // ----- Prices -----
  const prices = findPrices(flat);
  const msrpFound = prices.find((price) => price.isMsrp) ?? (() => {
    const labelled = /(msrp|retail value|retail|value)\s*[:\-]?\s*\$?\s?(\d[\d,]*(?:\.\d{1,2})?)/i.exec(flat);
    return labelled ? { value: money(labelled[2]) } : null;
  })();
  const sellingCandidates = prices.filter((price) => !price.isMsrp && price !== msrpFound);
  const labelledPrice = sellingCandidates.find((price) => price.labelled);
  const plainPrice = /(price|asking|sale|selling|our price|wholesale)\s*[:\-]?\s*\$?\s?(\d[\d,]*(?:\.\d{1,2})?)/i.exec(flat);
  let price = labelledPrice?.value ?? (plainPrice ? money(plainPrice[2]) : sellingCandidates[0]?.value ?? '');

  if (!labelledPrice && !plainPrice && sellingCandidates.length > 1) {
    warnings.push(`Several amounts were found and no price word was next to them. The first one ($${price}) is suggested. Check it.`);
  }
  if (!price) warnings.push('No selling price found. Type the price in.');
  const msrp = msrpFound?.value ?? '';
  if (!msrp) warnings.push('No retail value (MSRP) found. Type it in.');
  if (price && msrp && Number(price) > Number(msrp)) warnings.push(`The price ($${price}) is higher than the retail value ($${msrp}). Check both.`);

  // ----- Units and pallets -----
  const unitsMatch = /(\d[\d,]*)\s*(units?|pcs\.?|pieces?|items?|pc)\b/i.exec(flat);
  const units = unitsMatch ? money(unitsMatch[1]) : '';
  if (!units) warnings.push('No number of units found. Type it in.');
  const palletsMatch = /(\d{1,2})\s*pallets?\b/i.exec(flat);
  const pallets = palletsMatch ? palletsMatch[1] : '1';

  // ----- Condition -----
  const condition = CONDITIONS.find((entry) => entry.test.test(flat));
  if (!condition) warnings.push('The condition is not stated, so it is set to "Overstock". Check it.');
  const chosen = condition ?? CONDITIONS.at(-1); // Overstock is the default

  // ----- Category (the one whose keywords appear most often) -----
  let best = null;
  let bestScore = 0;
  for (const category of categories) {
    const score = (category.keywords ?? '').split(',').reduce((total, keyword) => total + countKeyword(lower, keyword.trim()), 0);
    if (score > bestScore) { best = category; bestScore = score; }
  }
  if (!best) warnings.push('No category matched the words in the post. Choose one.');

  // ----- Location -----
  const locationMatch = lines.map((line) => /(?:location|dock|depot|pick ?up|bin)\s*[:\-]\s*([^.;,]{2,60})/i.exec(line)).find(Boolean) ?? null;
  const location = locationMatch ? locationMatch[1].trim() : defaultLocation;
  if (!locationMatch) warnings.push(`No location in the post, so "${defaultLocation}" is used. Check it.`);

  // ----- Title -----
  const firstLine = lines.find((line) => /[a-z]{3}/i.test(line)) ?? '';
  const title = firstLine
    .replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\uFE0F]/gu, '')
    .replace(/\$\s?[\d,.]+/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-–—•*:|]+|[\s\-–—•*:|]+$/g, '')
    .slice(0, 200);
  if (!title) warnings.push('No title found. Type one in.');
  const shortTitle = title.split(' ').slice(0, 6).join(' ').slice(0, 80);

  // ----- Flash deal -----
  const flash = /\b(flash|today only|24 ?hr|24 hour|hours only|ends (tonight|today))\b/i.test(flat);

  // ----- Items (only lines with a barcode can be listed, because the item list is keyed by barcode) -----
  const items = [];
  let skipped = 0;
  for (const line of lines) {
    const barcode = /\b(\d{8,14})\b/.exec(line);
    const looksLikeItem = /^[-•*▪►\d(]/.test(line) || /\bx\s?\d|\(\s*\d+\s*\)|\b\d+\s*(pcs|pc|units?)\b/i.test(line);
    if (!barcode) {
      if (looksLikeItem && !/(\d+\s*pallets?|units?|total|price|msrp|lot)/i.test(line)) skipped += 1;
      continue;
    }
    const qtyMatch = /\bx\s?(\d{1,5})\b|\b(\d{1,5})\s*(?:x|pcs|pc|units?)\b|\(\s*(\d{1,5})\s*\)/i.exec(line);
    const qty = qtyMatch ? Number(qtyMatch[1] ?? qtyMatch[2] ?? qtyMatch[3]) : 1;
    const linePrice = findPrices(line)[0];
    if (!linePrice) { skipped += 1; continue; }
    const description = line
      .replace(barcode[0], '')
      .replace(/\$\s?[\d,.]+/g, '')
      .replace(qtyMatch?.[0] ?? '', '')
      .replace(/^[\s\-–—•*▪►:|,()]+|[\s\-–—•*▪►:|,()]+$/g, '')
      .replace(/\s{2,}/g, ' ')
      .replace(/\|/g, '/')
      .trim()
      .slice(0, 200);
    if (description.length < 2) { skipped += 1; continue; }
    items.push({ upc: barcode[1], description, condition: chosen.label, msrp: linePrice.value, qty: qty || 1 });
  }
  if (skipped) warnings.push(`${skipped} item line(s) had no barcode or no price, so they were not added to the item list. Add them by hand if you need them.`);

  const itemUnits = items.reduce((total, item) => total + item.qty, 0);
  if (units && items.length && itemUnits !== Number(units)) warnings.push(`The items add up to ${itemUnits} units, but the post says ${units}. Check the list.`);

  const manifestText = items.map((item) => `${item.upc} | ${item.description} | ${item.condition} | ${Number(item.msrp).toFixed(2)} | ${item.qty}`).join('\n');

  return {
    values: {
      lotNumber: lotNumber || nextLotNumber,
      kind: chosen.group === 'truckload' ? 'truckload' : 'pallet',
      division: best?.slug ?? '',
      title,
      shortTitle,
      conditionLabel: chosen.label,
      conditionTone: chosen.tone,
      conditionGroup: chosen.group,
      units,
      pallets,
      msrp,
      price,
      location,
      ribbon: '',
      isFlash: flash ? 'on' : '',
      isFeatured: '',
      stock: '1',
      minOrder: '1',
      video: '',
    },
    manifestText,
    items: items.length,
    warnings,
  };
}
