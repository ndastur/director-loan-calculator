import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeDirector } from '../src/engine/engine.js';

let n = 0;
const tx = (type, date, pounds) => ({ id: `b${++n}`, type, date, amount: Math.round(pounds * 100) });
const company = { yearEndMonth: 3, yearEndDay: 31 };
const year = (r, y) => r.bik.find((b) => b.year === y);

test('£12,000 outstanding all year at 3.75%: £450 benefit, Class 1A £67.50', () => {
  const r = computeDirector({ company, settings: { asAt: '2027-04-05' }, transactions: [tx('advance', '2026-03-01', 12000)] });
  const y = year(r, 2026);
  assert.equal(y.beneficial, true);
  assert.equal(y.cashAverage, 45000);
  assert.equal(y.cashPrecise, 45000);
  assert.equal(y.class1A, 6750);
});

test('£9,000 never exceeds £10,000: no benefit', () => {
  const r = computeDirector({ company, settings: { asAt: '2027-04-05' }, transactions: [tx('advance', '2026-03-01', 9000)] });
  assert.equal(year(r, 2026).cashAverage, 0);
});

test('loan made mid-year: whole tax months only for average, daily for precise', () => {
  const r = computeDirector({ company, settings: { asAt: '2027-04-05' }, transactions: [tx('advance', '2026-05-10', 20000)] });
  const y = year(r, 2026);
  assert.equal(y.months, 10);
  assert.equal(y.average, 62500);
  assert.equal(y.precise, Math.round((2000000 * 375 * 331) / 10000 / 365));
});

test('interest paid reduces the benefit', () => {
  const r = computeDirector({
    company,
    settings: { asAt: '2027-04-05' },
    transactions: [tx('advance', '2026-03-01', 12000), tx('interest_paid', '2027-03-31', 200)],
  });
  assert.equal(year(r, 2026).cashAverage, 25000);
});

test('balance spikes within the year: precise method warning', () => {
  const r = computeDirector({
    company,
    settings: { asAt: '2027-04-05' },
    transactions: [tx('advance', '2026-05-01', 50000), tx('repayment', '2027-03-01', 50000)],
  });
  const y = year(r, 2026);
  assert.ok(y.precise > y.average);
  assert.ok(r.warnings.some((w) => w.msg.includes('precise method gives a higher')));
});
