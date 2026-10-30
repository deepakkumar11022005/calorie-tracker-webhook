import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildTrend, MealRow, WeightRow } from '../src/lib/stats';

const meal = (local_date: string, kcal: number): MealRow => ({ local_date, kcal, protein_g: 10, carbs_g: 20, fat_g: 5 });
const weight = (id: number, local_date: string, weight_kg: number, muscle: number | null = null, fat: number | null = null): WeightRow => ({
    id,
    local_date,
    weight_kg,
    skeletal_muscle_kg: muscle,
    body_fat_pct: fat,
    source: 'text',
});

// Week ending Fri 30 Oct 2026: Sat 24 .. Fri 30
const END = '2026-10-30';

test('week view: one row per day and unlogged days are excluded, not zero', () => {
    const t = buildTrend({
        period: 'w',
        end: END,
        goal: 2000,
        meals: [meal('2026-10-26', 1000), meal('2026-10-26', 900), meal('2026-10-28', 2300)],
        weights: [],
        weightBefore: null,
    });
    assert.equal(t.rows.length, 7);
    assert.equal(t.rows[0].label, 'Sat 24 Oct');
    assert.equal(t.daysLogged, 2);
    assert.equal(t.avgKcal, 2100); // (1900 + 2300) / 2, not / 7
    assert.equal(t.daysOverGoal, 1);
    assert.equal(t.rows[2].avgKcal, 1900); // Mon 26
    assert.equal(t.rows[3].avgKcal, null); // Tue 27: nothing logged
});

test('previous period average is compared like for like', () => {
    const t = buildTrend({
        period: 'w',
        end: END,
        goal: 2000,
        meals: [meal('2026-10-20', 1800), meal('2026-10-21', 2200), meal('2026-10-29', 1500)],
        weights: [],
        weightBefore: null,
    });
    assert.equal(t.prevAvgKcal, 2000);
    assert.equal(t.avgKcal, 1500);
});

test('weights recorded on any day: change, gaps and body composition', () => {
    const t = buildTrend({
        period: 'w',
        end: END,
        goal: 2000,
        meals: [],
        weights: [weight(1, '2026-10-26', 74.8, 34.1, 18.9), weight(2, '2026-10-30', 74.4, 34.6, 18.3)],
        weightBefore: weight(0, '2026-10-14', 75.1),
    });
    assert.deepEqual(t.change, { from: 74.8, to: 74.4, delta: -0.4, days: 4 });
    assert.equal(t.sinceBefore?.delta, -0.7);
    assert.equal(t.sinceBefore?.days, 16);
    assert.deepEqual(t.muscle, { from: 34.1, to: 34.6 });
    assert.deepEqual(t.fatPct, { from: 18.9, to: 18.3 });
    assert.equal(t.rows[2].weightAvg, 74.8); // Mon 26
    assert.equal(t.rows[1].weightAvg, null); // a weight is never carried into days without one
});

test('a single weight gives no change figure', () => {
    const t = buildTrend({
        period: 'w',
        end: END,
        goal: 2000,
        meals: [],
        weights: [weight(1, '2026-10-30', 100)],
        weightBefore: null,
    });
    assert.equal(t.change, null);
    assert.equal(t.sinceBefore, null);
});

test('weights outside the window are ignored', () => {
    const t = buildTrend({
        period: 'w',
        end: END,
        goal: 2000,
        meals: [],
        weights: [weight(1, '2026-10-01', 90), weight(2, '2026-10-30', 100)],
        weightBefore: null,
    });
    assert.equal(t.weights.length, 1);
});

test('month and 3-month views bucket into weeks and 30-day months', () => {
    const month = buildTrend({ period: 'm', end: END, goal: 2000, meals: [meal('2026-10-30', 1800)], weights: [], weightBefore: null });
    assert.equal(month.rows.length, 4);
    assert.equal(month.rows[3].avgKcal, 1800);
    assert.equal(month.rows[3].daysLogged, 1);

    const q = buildTrend({
        period: 'q',
        end: END,
        goal: 2000,
        meals: [meal('2026-08-05', 2000), meal('2026-10-30', 1600)],
        weights: [weight(1, '2026-09-15', 99), weight(2, '2026-09-20', 98)],
        weightBefore: null,
    });
    assert.equal(q.rows.length, 3);
    assert.equal(q.rows[0].avgKcal, 2000);
    assert.equal(q.rows[2].avgKcal, 1600);
    assert.equal(q.rows[1].weightAvg, 98.5);
    assert.equal(q.rows[1].weightCount, 2);
});
