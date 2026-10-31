import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, diffDays, fmtDay, fmtRange, isValidTimezone, localDate, localHour, mealTypeForHour } from '../src/lib/time';

test('localDate follows the timezone, not the server', () => {
    const instant = new Date('2026-10-30T20:00:00Z');
    assert.equal(localDate('UTC', instant), '2026-10-30');
    assert.equal(localDate('Asia/Kolkata', instant), '2026-10-31'); // 01:30 IST next day
    assert.equal(localHour('Asia/Kolkata', instant), 1);
});

test('date arithmetic crosses month and year boundaries', () => {
    assert.equal(addDays('2026-10-30', 3), '2026-11-02');
    assert.equal(addDays('2026-01-02', -3), '2025-12-30');
    assert.equal(diffDays('2026-10-26', '2026-10-30'), 4);
    assert.equal(diffDays('2026-10-30', '2026-10-26'), -4);
});

test('formatting', () => {
    assert.equal(fmtDay('2026-10-30'), 'Fri 30 Oct');
    assert.equal(fmtRange('2026-10-19', '2026-10-25'), '19–25 Oct');
    assert.equal(fmtRange('2026-10-26', '2026-11-01'), '26 Oct–1 Nov');
});

test('meal type by hour', () => {
    assert.equal(mealTypeForHour(8), 'breakfast');
    assert.equal(mealTypeForHour(13), 'lunch');
    assert.equal(mealTypeForHour(17), 'snack');
    assert.equal(mealTypeForHour(21), 'dinner');
    assert.equal(mealTypeForHour(23), 'midnight_snack');
    assert.equal(mealTypeForHour(2), 'midnight_snack');
});

test('timezone validation', () => {
    assert.equal(isValidTimezone('Asia/Kolkata'), true);
    assert.equal(isValidTimezone('Mars/Olympus'), false);
});
