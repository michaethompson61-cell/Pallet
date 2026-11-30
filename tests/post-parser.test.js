import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parsePost } from '../src/services/postParser.js';

// The starting categories with their detection keywords (the same ones the site starts with).
const categories = [
  { slug: 'tools-hardware', keywords: 'drill,saw,tool,tools,dewalt,milwaukee,ryobi,hammer,wrench,sander,grinder,hardware' },
  { slug: 'small-appliances', keywords: 'kitchen,blender,coffee,keurig,ninja,air fryer,fryer,mixer,toaster,appliance,appliances,instant pot,cuisinart,vacuum' },
  { slug: 'consumer-tech', keywords: 'headphones,earbuds,speaker,tv,television,laptop,tablet,phone,camera,electronics,jbl,sony,bose,monitor,gaming,xbox,playstation' },
  { slug: 'target-overstock', keywords: 'target,overstock,big box,walmart,home depot,lowes,lowe\'s' },
  { slug: 'mystery-gaylords', keywords: 'mystery,gaylord,gaylords,returns,return,amazon,customer return,unmanifested' },
  { slug: 'truckloads', keywords: 'truckload,53ft,53 ft,trailer,full load,full truck,semi' },
];
const parse = (text) => parsePost({ text, categories, nextLotNumber: '4900', defaultLocation: 'Forest City Depot' });

describe('reading a clear post', () => {
  const result = parse(`🔥 FLASH PALLET 🔥 Tools & Hardware Overstock Pallet
Lot 4855
• 64 units • MSRP $5,800
Asking $1,450 OBO
Location: Forest City Depot Dock B
Includes DeWalt drill kits and Milwaukee saws
885911532014 DeWalt 20V Drill Kit x3 $229.00
028877024543 Milwaukee M18 Saw x2 $199.00`);

  it('finds every detail', () => {
    const v = result.values;
    assert.equal(v.lotNumber, '4855');
    assert.equal(v.price, '1450');
    assert.equal(v.msrp, '5800');
    assert.equal(v.units, '64');
    assert.equal(v.division, 'tools-hardware');
    assert.equal(v.conditionLabel, 'Overstock');
    assert.equal(v.conditionTone, 'green');
    assert.equal(v.location, 'Forest City Depot Dock B');
    assert.equal(v.isFlash, 'on', '"FLASH" makes it a flash deal');
    assert.equal(v.title, 'FLASH PALLET Tools & Hardware Overstock Pallet', 'emoji and price removed from the title');
    assert.equal(v.shortTitle, 'FLASH PALLET Tools & Hardware Overstock');
  });

  it('builds the item list with quantities and unit prices', () => {
    assert.equal(result.items, 2);
    assert.equal(result.manifestText, '885911532014 | DeWalt 20V Drill Kit | Overstock | 229.00 | 3\n028877024543 | Milwaukee M18 Saw | Overstock | 199.00 | 2');
  });

  it('notes that the item quantities (5) do not add up to the 64 units', () => {
    assert.ok(result.warnings.some((w) => /add up to 5 units, but the post says 64/.test(w)));
  });
});

describe('reading a returns post with no lot number or location', () => {
  const result = parse(`Kitchen Customer Returns pallet - 40 units
Retail $2,000
Price: $600
Ninja and Keurig small appliances`);

  it('picks the category from the words in the post, and suggests the next lot number', () => {
    assert.equal(result.values.division, 'small-appliances', 'kitchen, ninja and keurig outweigh "returns"');
    assert.equal(result.values.conditionLabel, 'Customer Returns');
    assert.equal(result.values.conditionGroup, 'returns');
    assert.equal(result.values.lotNumber, '4900');
    assert.equal(result.values.price, '600');
    assert.equal(result.values.msrp, '2000');
    assert.equal(result.values.location, 'Forest City Depot', 'the default is used and the owner is told');
    assert.ok(result.warnings.some((w) => /No lot number/.test(w)));
    assert.ok(result.warnings.some((w) => /No location/.test(w)));
  });
});

describe('reading a truckload post', () => {
  const result = parse(`53ft Truckload - mixed retail returns
$18,500 total
Approx 2,400 units. MSRP: $95,000.`);

  it('recognises a truckload and its value', () => {
    assert.equal(result.values.kind, 'truckload');
    assert.equal(result.values.conditionLabel, 'Truckload');
    assert.equal(result.values.conditionGroup, 'truckload');
    assert.equal(result.values.units, '2400');
    assert.equal(result.values.msrp, '95000');
    assert.equal(result.values.price, '18500');
    assert.equal(result.values.division, 'truckloads');
  });
});

describe('a vague post', () => {
  const result = parse(`Pallet of stuff
$50 $80 $120`);

  it('does not guess quietly: every missing or unsure detail is reported', () => {
    const messages = result.warnings.join(' | ');
    assert.match(messages, /Several amounts were found/);
    assert.match(messages, /No retail value \(MSRP\) found/);
    assert.match(messages, /No number of units found/);
    assert.match(messages, /condition is not stated/);
    assert.match(messages, /No category matched/);
    assert.equal(result.values.division, '');
    assert.equal(result.values.msrp, '');
    assert.equal(result.values.units, '');
  });
});

describe('edge cases', () => {
  it('never produces an item without a barcode or a price', () => {
    const result = parse(`Overstock tools 40 units MSRP $900
- DeWalt drill x2 no barcode $100
- 885911532099 Mystery item x1
- 885911532100 Saw x1 $50`);
    assert.equal(result.items, 1, 'only the line with a barcode AND a price is listed');
    assert.match(result.manifestText, /^885911532100 \| Saw \| Overstock \| 50\.00 \| 1$/);
  });

  it('keeps an explicit lot number as written, in capitals', () => {
    assert.equal(parse('Lot ftl-7002 Truckload 53ft $9,000 MSRP $40,000 1200 units').values.lotNumber, 'FTL-7002');
  });

  it('ignores a number that is not a lot number', () => {
    assert.equal(parse('Hot deal #12 on tools $200 MSRP $900 40 units').values.lotNumber, '4900');
  });

  it('handles an empty post without crashing', () => {
    const result = parse('');
    assert.equal(result.values.title, '');
    assert.ok(result.warnings.length >= 5);
  });
});
