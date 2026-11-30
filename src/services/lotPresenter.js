import { formatMoney, perUnitCents, savingsPercent } from '../utils/money.js';

// Turns a database row into the object the views use. All display formatting happens here, not in templates.
export function presentLot(row) {
  const isTruckload = row.kind === 'truckload';
  // Only the lot number and the photo are required. A text that is empty, or a number that is 0, means "not given yet":
  // the pages leave it out instead of showing "$0.00" or "0 Units".
  const hasPrice = row.price_cents > 0;
  const hasMsrp = row.msrp_cents > 0;
  const hasUnits = row.units > 0;
  const hasSavings = hasPrice && hasMsrp && row.msrp_cents > row.price_cents;
  const badgeLabel = isTruckload ? 'FTL 53FT LOAD' : `LOT #${row.lot_number}`;
  const perUnit = hasPrice && hasUnits ? formatMoney(perUnitCents(row.price_cents, row.units)) : '';
  const perPallet = hasPrice ? formatMoney(perUnitCents(row.price_cents, row.pallets)) : '';
  const manifestUrl = (format) => `/manifests/lots/${encodeURIComponent(row.lot_number)}/${format}`;

  return {
    id: row.id,
    lotNumber: row.lot_number,
    url: `/lots/${encodeURIComponent(row.lot_number)}`,
    kind: row.kind,
    isTruckload,
    badgeLabel,
    divisionSlug: row.division_slug,
    hasTitle: row.title !== '',
    title: row.title || badgeLabel,
    shortTitle: row.short_title || row.title || badgeLabel,
    hasCondition: row.condition_label !== '',
    conditionLabel: row.condition_label,
    conditionTone: row.condition_tone,
    conditionGroup: row.condition_group,
    units: row.units,
    hasUnits,
    unitsLabel: !hasUnits ? '' : isTruckload ? `~${row.units.toLocaleString('en-US')}+ Units` : `${row.units} Units`,
    pallets: row.pallets,
    msrpCents: row.msrp_cents,
    priceCents: row.price_cents,
    hasMsrp,
    hasPrice,
    hasSavings,
    canOrder: hasPrice && row.stock > 0,
    msrp: hasMsrp ? formatMoney(row.msrp_cents) : '',
    price: hasPrice ? formatMoney(row.price_cents) : 'Price not set yet',
    perUnit,
    perPallet,
    msrpLabel: isTruckload ? 'Est. Total Retail Value:' : 'Est. Retail MSRP:',
    averageLabel: isTruckload ? 'Average Per Pallet:' : 'Estimated Per Unit:',
    averageValue: !hasPrice ? '' : isTruckload ? `${perPallet} / pallet` : hasUnits ? `${perUnit} / unit` : '',
    priceLabel: isTruckload ? 'Truckload Price:' : 'Wholesale Lot Price:',
    locationIcon: isTruckload ? 'local_shipping' : 'pin_drop',
    addLabel: isTruckload ? 'Reserve Full Truckload' : 'Add Pallet to Order',
    addIcon: isTruckload ? 'local_shipping' : 'add_shopping_cart',
    breakdownUrl: `/lots/${encodeURIComponent(row.lot_number)}/breakdown`,
    manifestPreviewUrl: manifestUrl('preview'),
    manifestCsvUrl: manifestUrl('csv'),
    manifestPdfUrl: manifestUrl('pdf'),
    savings: hasSavings ? savingsPercent(row.msrp_cents, row.price_cents) : 0,
    hasLocation: row.location_label !== '',
    location: row.location_label,
    // Known only when the query counted the item list (the lists and the pallet page do); otherwise assumed to exist.
    hasManifest: row.manifest_count === undefined ? true : row.manifest_count > 0,
    ribbon: row.ribbon,
    isFlash: Boolean(row.is_flash),
    isFeatured: Boolean(row.is_featured),
    stock: row.stock,
    minOrder: row.min_order,
    inStock: row.stock > 0,
    image: row.image_url,
    gallery: JSON.parse(row.gallery_json),
    video: row.video_url,
  };
}
