import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { breakdown, groupManifest, itemKey } from '../src/utils/manifest.js';

describe('grouping a manifest', () => {
  it('adds up identical items, keeps the first image and the order of first appearance', () => {
    const grouped = groupManifest([
      { upc: 'A1', description: 'Drill', condition: 'Overstock', msrpCents: 22900, qty: 1, image: null },
      { upc: 'B2', description: 'Saw', condition: 'Overstock', msrpCents: 10000, qty: 2 },
      { upc: 'A1', description: 'Drill', condition: 'Overstock', msrpCents: 22900, qty: 3, image: '/uploads/lots/x.jpg' },
    ]);
    assert.deepEqual(grouped.map((line) => [line.upc, line.qty, line.image]), [['A1', 4, '/uploads/lots/x.jpg'], ['B2', 2, null]]);
  });

  it('treats the same UPC with a different price or condition as a different item', () => {
    const grouped = groupManifest([
      { upc: 'A1', description: 'Drill', condition: 'Overstock', msrpCents: 100, qty: 1 },
      { upc: 'A1', description: 'Drill', condition: 'Shelf Pull', msrpCents: 100, qty: 1 },
      { upc: 'A1', description: 'Drill', condition: 'Overstock', msrpCents: 200, qty: 1 },
    ]);
    assert.equal(grouped.length, 3);
    assert.notEqual(itemKey({ upc: 'a', description: 'b', condition: 'c', msrpCents: 1 }), itemKey({ upc: 'a', description: 'b', condition: 'c', msrpCents: 2 }));
  });

  it('accepts database-style rows too', () => {
    const grouped = groupManifest([{ upc: 'Z', description: 'D', condition: 'C', msrp_cents: 500, quantity: 2, image_url: '/i.jpg' }, { upc: 'Z', description: 'D', condition: 'C', msrp_cents: 500, quantity: 1 }]);
    assert.deepEqual(grouped, [{ upc: 'Z', description: 'D', condition: 'C', msrpCents: 500, qty: 3, image: '/i.jpg' }]);
  });
});

describe('the price breakdown', () => {
  const items = [
    { upc: '1', description: 'Drill', condition: 'Overstock', msrpCents: 22900, qty: 2 },
    { upc: '2', description: 'Headphones', condition: 'Box Damaged', msrpCents: 34800, qty: 3 },
    { upc: '3', description: 'Blender', condition: 'Overstock', msrpCents: 8999, qty: 1 },
  ];

  it('gives every item a share whose total is exactly the pallet price', () => {
    const result = breakdown(items, 60000);
    const shares = result.lines.reduce((sum, line) => sum + line.shareCents, 0);
    assert.equal(shares, 60000);
    assert.equal(result.totalRetailCents, 22900 * 2 + 34800 * 3 + 8999);
    assert.equal(result.totalUnits, 6);
    assert.equal(result.distinctItems, 3);
  });

  it('shares are proportional to retail value, and unit share is line share divided by quantity', () => {
    const result = breakdown(items, 60000);
    const [drill] = result.lines;
    const expected = Math.round((60000 * 45800) / result.totalRetailCents);
    assert.equal(drill.shareCents, expected);
    assert.equal(drill.unitShareCents, Math.round(expected / 2));
    assert.equal(drill.lineRetailCents, 45800);
  });

  it('is exact on awkward numbers and never gives a negative share', () => {
    for (const price of [1, 2, 3, 99, 100001, 123457]) {
      const result = breakdown([{ upc: 'a', description: 'x', condition: 'c', msrpCents: 333, qty: 1 }, { upc: 'b', description: 'y', condition: 'c', msrpCents: 777, qty: 7 }, { upc: 'c', description: 'z', condition: 'c', msrpCents: 1, qty: 13 }], price);
      assert.equal(result.lines.reduce((sum, line) => sum + line.shareCents, 0), price);
      assert.ok(result.lines.every((line) => line.shareCents >= 0));
    }
  });

  it('handles an empty manifest and zero retail value without dividing by zero', () => {
    assert.deepEqual(breakdown([], 5000).lines, []);
    const zero = breakdown([{ upc: 'a', description: 'x', condition: 'c', msrpCents: 0, qty: 2 }], 5000);
    assert.equal(zero.lines[0].shareCents, 5000);
  });
});
