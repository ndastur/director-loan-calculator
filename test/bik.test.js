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

test('interest paid at the official rate: no benefit, flagged as covered', () => {
  const r = computeDirector({
    company,
    settings: { asAt: '2027-04-05' },
    transactions: [tx('advance', '2026-03-01', 12000), tx('interest_paid', '2027-03-31', 450)],
  });
  const y = year(r, 2026);
  assert.equal(y.beneficial, true);
  assert.equal(y.coveredByInterest, true);
  assert.equal(y.cashAverage, 0);
  assert.equal(y.class1A, 0);
  assert.ok(r.warnings.some((w) => w.msg.includes('no taxable benefit')));
});

test('interest paid above the official rate: still no benefit, never negative', () => {
  const r = computeDirector({
    company,
    settings: { asAt: '2027-04-05' },
    transactions: [tx('advance', '2026-03-01', 12000), tx('interest_paid', '2027-03-31', 600)],
  });
  const y = year(r, 2026);
  assert.equal(y.coveredByInterest, true);
  assert.equal(y.cashAverage, 0);
  assert.equal(y.cashPrecise, 0);
});

test('interest paid below the official rate: shortfall shown', () => {
  const r = computeDirector({
    company,
    settings: { asAt: '2027-04-05' },
    transactions: [tx('advance', '2026-03-01', 12000), tx('interest_paid', '2027-03-31', 200)],
  });
  assert.equal(year(r, 2026).coveredByInterest, false);
  assert.ok(r.warnings.some((w) => w.msg.includes('A further £250.00 paid for the year')));
});

test('interest paid after 5 April counts for the year it is paid for', () => {
  const r = computeDirector({
    company,
    settings: { asAt: '2027-07-05' },
    transactions: [tx('advance', '2026-03-01', 12000), { ...tx('interest_paid', '2027-05-31', 450), forYear: 2026 }],
  });
  const y = year(r, 2026);
  assert.equal(y.interestPaid, 45000);
  assert.equal(y.coveredByInterest, true);
  assert.equal(year(r, 2027).interestPaid, 0);
  assert.ok(r.warnings.some((w) => w.msg.includes('is counted for this year')));
});

test('interest paid after 5 April without a year counts for the year paid in', () => {
  const r = computeDirector({
    company,
    settings: { asAt: '2027-07-05' },
    transactions: [tx('advance', '2026-03-01', 12000), tx('interest_paid', '2027-05-31', 450)],
  });
  assert.equal(year(r, 2026).interestPaid, 0);
  assert.equal(year(r, 2026).cashAverage, 45000);
  assert.equal(year(r, 2027).interestPaid, 45000);
});

test('dividend tax estimate 2026/27: £500 allowance, then 10.75%, 35.75%, 39.35%', async () => {
  const { dividendTaxEstimate } = await import('../src/engine/divtax.js');
  const e = dividendTaxEstimate(2000000, 2026);
  assert.equal(e.taxable, 1950000);
  assert.deepEqual(e.bands.map((b) => b.tax), [209625, 697125, 767325]);
  assert.equal(dividendTaxEstimate(40000, 2026).taxable, 0);
  assert.equal(dividendTaxEstimate(2000000, 2025).bands[0].tax, Math.round(1950000 * 0.0875));
});

test('dividend cost of clearing a loan: no allowance, marginal rates', async () => {
  const { dividendTaxEstimate } = await import('../src/engine/divtax.js');
  const e = dividendTaxEstimate(150000, 2026, { useAllowance: false });
  assert.deepEqual(e.bands.map((b) => b.tax), [16125, 53625, 59025]);
});

test('carrying cost of £6,000 outstanding: 3.75% benefit, income tax and Class 1A', async () => {
  const { loanCarryingCost } = await import('../src/engine/divtax.js');
  const { toDay } = await import('../src/engine/dates.js');
  const c = loanCarryingCost(600000, toDay('2027-12-31'));
  assert.equal(c.benefit, 22500);
  assert.deepEqual(c.incomeTax, [4500, 9000, 10125]);
  assert.equal(c.class1A, 3375);
});
