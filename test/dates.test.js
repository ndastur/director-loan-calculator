import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toDay, fromDay, ctDueDate, taxYearOf } from '../src/engine/dates.js';
import { buildPeriods } from '../src/engine/periods.js';

const due = (iso) => fromDay(ctDueDate(toDay(iso)));

test('CT due date is 9 months and 1 day after AP end (HMRC month-end practice)', () => {
  assert.equal(due('2026-03-31'), '2027-01-01');
  assert.equal(due('2025-06-30'), '2026-04-01');
  assert.equal(due('2014-12-31'), '2015-10-01');
  assert.equal(due('2025-09-30'), '2026-07-01');
  assert.equal(due('2025-11-30'), '2026-09-01');
  assert.equal(due('2025-08-15'), '2026-05-16');
  assert.equal(due('2015-04-30'), '2016-02-01');
});

test('tax year boundary is 6 April', () => {
  assert.equal(taxYearOf(toDay('2026-04-05')), 2025);
  assert.equal(taxYearOf(toDay('2026-04-06')), 2026);
});

test('invalid dates are rejected', () => {
  assert.throws(() => toDay('2026-02-30'));
  assert.throws(() => toDay('29/11/2026'));
});

test('periods cover the earliest transaction to the as-at date', () => {
  const { periods } = buildPeriods({ yearEndMonth: 3, yearEndDay: 31 }, toDay('2024-05-10'), toDay('2026-11-29'));
  assert.deepEqual(
    periods.map((x) => [fromDay(x.start), fromDay(x.end)]),
    [['2024-04-01', '2025-03-31'], ['2025-04-01', '2026-03-31'], ['2026-04-01', '2027-03-31']],
  );
});

test('transaction on the year end day falls in the period ending that day', () => {
  const { periods } = buildPeriods({ yearEndMonth: 6, yearEndDay: 30 }, toDay('2025-06-30'), toDay('2025-07-01'));
  assert.equal(fromDay(periods[0].end), '2025-06-30');
  assert.equal(periods.length, 2);
});

test('28 February year end stays 28 February in leap years', () => {
  const { periods } = buildPeriods({ yearEndMonth: 2, yearEndDay: 28 }, toDay('2023-06-01'), toDay('2024-06-01'));
  assert.deepEqual(periods.map((x) => fromDay(x.end)), ['2024-02-28', '2025-02-28']);
});

test('invalid year end is rejected', () => {
  assert.throws(() => buildPeriods({ yearEndMonth: 2, yearEndDay: 31 }, 0, 1));
  assert.throws(() => buildPeriods({}, 0, 1));
});
