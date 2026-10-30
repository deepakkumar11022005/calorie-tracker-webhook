import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bmi, deltaStr, fatMassKg, goalProgress, parseWeightArg, validFat, validMuscle } from '../src/lib/weight';

test('parseWeightArg accepts common forms', () => {
    assert.equal(parseWeightArg('98'), 98);
    assert.equal(parseWeightArg('98.4'), 98.4);
    assert.equal(parseWeightArg('98,4'), 98.4);
    assert.equal(parseWeightArg(' 98 kg '), 98);
});

test('parseWeightArg rejects nonsense and out-of-range values', () => {
    assert.equal(parseWeightArg('abc'), null);
    assert.equal(parseWeightArg('5'), null);
    assert.equal(parseWeightArg('400'), null);
    assert.equal(parseWeightArg(''), null);
});

test('InBody sanity checks', () => {
    assert.equal(validMuscle(34.6, 74.4), true);
    assert.equal(validMuscle(80, 74.4), false); // muscle cannot exceed body weight
    assert.equal(validFat(18.3), true);
    assert.equal(validFat(1), false);
});

test('derived values are plain arithmetic', () => {
    assert.equal(fatMassKg(74.4, 18.3), 13.6);
    assert.equal(bmi(100, 173), 33.4);
});

test('goalProgress for a 100 -> 80 kg loss', () => {
    const start = goalProgress(100, 80, 100);
    assert.equal(start.kind, 'lose');
    assert.equal(start.pct, 0);
    assert.equal(start.remaining, 20);

    const mid = goalProgress(100, 80, 90);
    assert.equal(mid.pct, 50);
    assert.equal(mid.remaining, 10);
    assert.equal(mid.reached, false);

    const done = goalProgress(100, 80, 79);
    assert.equal(done.reached, true);
    assert.equal(done.remaining, 0);
    assert.equal(done.pct, 100);

    assert.equal(goalProgress(100, 80, 105).pct, 0); // gained: clamped, not negative
});

test('goalProgress handles gaining and maintaining', () => {
    const gain = goalProgress(70, 80, 75);
    assert.equal(gain.kind, 'gain');
    assert.equal(gain.pct, 50);
    assert.equal(gain.remaining, 5);
    assert.equal(goalProgress(80, 80, 82).kind, 'maintain');
});

test('deltaStr signs', () => {
    assert.equal(deltaStr(-0.4), '−0.4 kg');
    assert.equal(deltaStr(1.26), '+1.3 kg');
    assert.equal(deltaStr(0), '±0.0 kg');
});
