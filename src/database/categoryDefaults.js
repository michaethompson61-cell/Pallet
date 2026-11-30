// The categories the site started with. Applied once (after the first start) so that the owner's later
// changes in the Controller's Room are never overwritten.
const DEFAULTS = [
  { slug: 'tools-hardware', sort: 1, keywords: 'drill,saw,tool,tools,dewalt,milwaukee,ryobi,hammer,wrench,sander,grinder,hardware' },
  { slug: 'small-appliances', sort: 2, keywords: 'kitchen,blender,coffee,keurig,ninja,air fryer,fryer,mixer,toaster,appliance,appliances,instant pot,cuisinart,vacuum' },
  { slug: 'consumer-tech', sort: 3, keywords: 'headphones,earbuds,speaker,tv,television,laptop,tablet,phone,camera,electronics,jbl,sony,bose,monitor,gaming,xbox,playstation' },
  { slug: 'target-overstock', sort: 4, keywords: 'target,overstock,big box,walmart,home depot,lowes,lowe\'s' },
  { slug: 'mystery-gaylords', sort: 5, keywords: 'mystery,gaylord,gaylords,returns,return,amazon,customer return,unmanifested' },
  { slug: 'truckloads', sort: 6, keywords: 'truckload,53ft,53 ft,trailer,full load,full truck,semi' },
];

export const UNSORTED = 'unsorted';

// A pallet without a category lives here. It is never shown as a category of its own: those pallets appear in "All pallets" and in search.
export function ensureSystemCategories(db) {
  db.prepare(`
    INSERT OR IGNORE INTO divisions (slug, name, blurb, icon, sort_order, visible, keywords)
    VALUES ('unsorted', 'Unsorted', 'Pallets that have not been given a category yet', 'inventory_2', 9999, 1, '')
  `).run();
}

// Categories added once, after the first start (the owner can rename, hide or delete them afterwards and they will not come back).
const EXTRA = [
  { slug: 'toys-games', name: 'Toys & Games', blurb: 'Toys, Lego, dolls, plush, games', icon: 'toys', sort: 7, keywords: 'toy,toys,lego,doll,dolls,barbie,plush,game,games,puzzle,action figure,hot wheels' },
  { slug: 'apparel-shoes', name: 'Apparel & Shoes', blurb: 'Clothing, shoes, bags', icon: 'checkroom', sort: 8, keywords: 'clothing,clothes,apparel,shirt,jeans,shoes,sneakers,nike,adidas,shein,jacket,dress' },
  { slug: 'home-household', name: 'Home & Household', blurb: 'Bedding, decor, drinkware, storage, candles', icon: 'chair', sort: 9, keywords: 'bedding,pillow,blanket,decor,candle,candles,tumbler,stanley,storage,sterilite,furniture,lamp' },
];

export function applyExtraCategories(db) {
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'categories_extra_applied'").get()) return;

  const insert = db.prepare('INSERT OR IGNORE INTO divisions (slug, name, blurb, icon, sort_order, visible, keywords) VALUES (?, ?, ?, ?, ?, 1, ?)');
  db.transaction(() => {
    for (const category of EXTRA) insert.run(category.slug, category.name, category.blurb, category.icon, category.sort, category.keywords);
    db.prepare("INSERT INTO settings (key, value) VALUES ('categories_extra_applied', 'true')").run();
  })();
}

export function applyCategoryDefaults(db) {
  const done = db.prepare("SELECT 1 FROM settings WHERE key = 'categories_defaults_applied'").get();
  if (done) return;

  const update = db.prepare('UPDATE divisions SET sort_order = ?, keywords = ? WHERE slug = ?');
  db.transaction(() => {
    for (const entry of DEFAULTS) update.run(entry.sort, entry.keywords, entry.slug);
    db.prepare("INSERT INTO settings (key, value) VALUES ('categories_defaults_applied', 'true')").run();
  })();
}
