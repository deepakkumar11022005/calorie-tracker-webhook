import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAmount, qtyLabel, sanitizeItem, sanitizeItems, scaleItem, stepFor, sumItems, unitsMatch } from '../src/lib/nutrition';

const idli = { dish: 'Idli', qty: 2, unit: 'pieces', kcal: 120, protein_g: 4, carbs_g: 24, fat_g: 1 };

test('sanitizeItem rounds and defaults', () => {
    const it = sanitizeItem({ dish: ' Banana ', kcal: 104.6, protein_g: '1.26', carbs_g: 27, fat_g: -3 });
    assert.deepEqual(it, { dish: 'Banana', qty: 1, unit: 'serving', kcal: 105, protein_g: 1.3, carbs_g: 27, fat_g: 0 });
});

test('sanitizeItem rejects unusable model output', () => {
    assert.equal(sanitizeItem({ dish: 'Cake', kcal: -50 }), null);
    assert.equal(sanitizeItem({ dish: 'Cake', kcal: 9000 }), null);
    assert.equal(sanitizeItem({ dish: '', kcal: 100 }), null);
    assert.equal(sanitizeItem({ dish: 'X', kcal: 'lots' }), null);
    assert.equal(sanitizeItem(null), null);
    assert.deepEqual(sanitizeItems('nope'), []);
    assert.equal(sanitizeItems([idli, { dish: 'bad', kcal: -1 }]).length, 1);
});

test('scaleItem is linear', () => {
    const half = scaleItem(idli, 0.5);
    assert.equal(half.qty, 1);
    assert.equal(half.kcal, 60);
    assert.equal(half.protein_g, 2);
    const triple = scaleItem(idli, 1.5);
    assert.equal(triple.qty, 3);
    assert.equal(triple.kcal, 180);
    assert.equal(scaleItem(idli, 0), idli); // invalid factor leaves the item alone
});

test('step sizes follow the unit', () => {
    assert.equal(stepFor('pieces'), 1);
    assert.equal(stepFor('g'), 25);
    assert.equal(stepFor('bowl'), 0.5);
});

test('parseAmount and unitsMatch', () => {
    assert.deepEqual(parseAmount('3'), { value: 3, unit: '' });
    assert.deepEqual(parseAmount('150 g'), { value: 150, unit: 'g' });
    assert.deepEqual(parseAmount('1,5 bowl'), { value: 1.5, unit: 'bowl' });
    assert.equal(parseAmount('half a bowl'), null);
    assert.equal(parseAmount('0'), null);
    assert.equal(unitsMatch('', 'pieces'), true);
    assert.equal(unitsMatch('piece', 'pieces'), true);
    assert.equal(unitsMatch('gram', 'g'), true);
    assert.equal(unitsMatch('cup', 'bowl'), false);
});

test('labels and sums', () => {
    assert.equal(qtyLabel(2, 'pieces'), '2 pieces');
    assert.equal(qtyLabel(1, 'serving'), '1 serving');
    assert.equal(qtyLabel(0.5, 'bowl'), '0.5 bowl');
    assert.deepEqual(sumItems([idli, idli]), { kcal: 240, protein_g: 8, carbs_g: 48, fat_g: 2 });
});
