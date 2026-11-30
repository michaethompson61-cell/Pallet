// Pure manifest maths, shared by the store pages, the downloads, the import and the Controller's Room.
// Money is always whole cents.

// Two rows are the same item when UPC, description, condition and unit MSRP all match.
export const itemKey = (line) => JSON.stringify([line.upc, line.description, line.condition, line.msrpCents ?? line.msrp_cents]);

// Adds up the quantities of identical items, keeping the order each item was first seen.
// `image` is kept from the first row that has one.
export function groupManifest(rows) {
  const groups = new Map();

  for (const row of rows) {
    const key = itemKey(row);
    const msrpCents = row.msrpCents ?? row.msrp_cents;
    const existing = groups.get(key);

    if (existing) {
      existing.qty += row.qty ?? row.quantity ?? 1;
      existing.image ??= row.image ?? row.image_url ?? null;
    } else {
      groups.set(key, {
        upc: row.upc,
        description: row.description,
        condition: row.condition,
        msrpCents,
        qty: row.qty ?? row.quantity ?? 1,
        image: row.image ?? row.image_url ?? null,
      });
    }
  }

  return [...groups.values()];
}

// Shows where the pallet price comes from. Each item's share of the price is proportional to its retail value
// (unit MSRP x quantity), so the shares always add up to exactly the pallet price.
export function breakdown(items, priceCents) {
  const lines = items.map((item) => ({ ...item, lineRetailCents: item.msrpCents * item.qty }));
  const totalRetailCents = lines.reduce((sum, line) => sum + line.lineRetailCents, 0);
  const totalUnits = lines.reduce((sum, line) => sum + line.qty, 0);
  let allocated = 0;

  lines.forEach((line, index) => {
    if (index === lines.length - 1) {
      line.shareCents = priceCents - allocated; // the last line takes the rounding difference
    } else {
      line.shareCents = totalRetailCents === 0 ? 0 : Math.round((priceCents * line.lineRetailCents) / totalRetailCents);
      allocated += line.shareCents;
    }
    line.unitShareCents = Math.round(line.shareCents / line.qty);
  });

  return { lines, totalRetailCents, totalUnits, distinctItems: lines.length, priceCents };
}
