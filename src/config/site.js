// Business details taken from the design. Edit here and every page updates.
export const site = {
  name: "Jeff's Mega Store",
  tagline: 'Wholesale & Liquidation Depot',
  outletLabel: 'Verified Outlet Store',
  addressName: "Flea Town USA - Jeff's Mega Store",
  street: '187 Victory Dr',
  city: 'Forest City',
  state: 'NC',
  zip: '28043',
  phoneDisplay: '+1 (646) 653-0457',
  phoneShort: '(646) 653-0457',
  phoneHref: 'tel:+16466530457',
  email: 'palletliquidation252@gmail.com',
  reservationMinutes: 30,
  year: 2025,
};

site.addressLine = `${site.street}, ${site.city}, ${site.state} ${site.zip}`;

// "Cart | Jeff's Mega Store" style titles, built in one place.
export const pageTitle = (label) => `${label} | ${site.name}`;
