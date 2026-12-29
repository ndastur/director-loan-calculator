import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeDirector } from '../src/engine/engine.js';
import { toDay } from '../src/engine/dates.js';

let n = 0;
const tx = (type, date, pounds, extra = {}) => ({ id: `t${++n}`, type, date, amount: Math.round(pounds * 100), ...extra });
const ap = (res, endIso) => res.periods.find((p) => p.end === toDay(endIso));
const gbp = (p) => p / 100;

const dec = { yearEndMonth: 12, yearEndDay: 31 };

test('CTM61630 example 1: repay before year end, redraw in AP2, whole AP1 loan chargeable', () => {
  const r = computeDirector({
    company: dec,
    settings: { asAt: '2016-12-31' },
    transactions: [tx('advance', '2014-03-01', 6000), tx('repayment', '2014-12-29', 6000), tx('advance', '2015-01-03', 6000)],
  });
  assert.equal(gbp(ap(r, '2014-12-31').chargeable), 6000);
  assert.equal(gbp(ap(r, '2015-12-31').chargeable), 0);
});

test('CTM61630 example 2: repayment exceeds new loan, excess relieves AP1', () => {
  const r = computeDirector({
    company: dec,
    settings: { asAt: '2016-12-31' },
    transactions: [tx('advance', '2014-03-01', 6000), tx('repayment', '2014-12-29', 10000), tx('advance', '2015-01-03', 6000)],
  });
  assert.equal(gbp(ap(r, '2014-12-31').chargeable), 2000);
});

test('CTM61630 example 3: loans before and after the repayment within 30 days are matched', () => {
  const r = computeDirector({
    company: { yearEndMonth: 4, yearEndDay: 30 },
    settings: { asAt: '2017-06-01' },
    transactions: [
      tx('advance', '2014-06-01', 2500000),
      tx('advance', '2016-01-11', 50000),
      tx('repayment', '2016-01-27', 2500000),
      tx('advance', '2016-01-29', 100000),
      tx('advance', '2016-02-25', 150000),
    ],
  });
  assert.equal(gbp(ap(r, '2015-04-30').chargeable), 300000);
  assert.equal(gbp(ap(r, '2016-04-30').chargeable), 0);
});

const ctm61640 = (arrangements) => [
  tx('advance', '2014-01-01', 50000),
  tx('repayment', '2014-11-01', 20000),
  tx('advance', '2014-11-20', 10000),
  tx('repayment', '2014-12-15', 10000),
  tx('advance', '2015-01-01', 25000),
  tx('repayment', '2015-08-01', 35000, { arrangements }),
  tx('advance', '2015-11-01', 55000),
];

test('CTM61640: 30-day rule plus arrangements rule gives £40,000 (AP1) and £35,000 (AP2)', () => {
  const r = computeDirector({ company: dec, settings: { asAt: '2017-12-31' }, transactions: ctm61640(true) });
  assert.equal(gbp(ap(r, '2014-12-31').chargeable), 40000);
  assert.equal(gbp(ap(r, '2015-12-31').chargeable), 35000);
  assert.equal(gbp(r.summary.balance), 75000);
});

test('CTM61640 without arrangements: same total, warning raised for the 1 Aug repayment', () => {
  const r = computeDirector({ company: dec, settings: { asAt: '2017-12-31' }, transactions: ctm61640(false) });
  assert.equal(gbp(ap(r, '2014-12-31').chargeable), 5000);
  assert.equal(gbp(ap(r, '2015-12-31').chargeable), 70000);
  assert.ok(r.warnings.some((w) => w.msg.includes('arrangements rule applies')));
});

test('dividend credited is outside the B&B rules', () => {
  const r = computeDirector({
    company: dec,
    settings: { asAt: '2016-12-31' },
    transactions: [tx('advance', '2014-03-01', 6000), tx('dividend', '2014-12-29', 6000), tx('advance', '2015-01-03', 6000)],
  });
  assert.equal(gbp(ap(r, '2014-12-31').chargeable), 0);
  assert.equal(gbp(ap(r, '2015-12-31').chargeable), 6000);
});

const june = { yearEndMonth: 6, yearEndDay: 30 };
const split = [tx('advance', '2026-03-01', 20000), tx('advance', '2026-05-01', 20000), tx('repayment', '2026-07-15', 20000)];

test('rate split across 6 April 2026: deadline-aware default clears the 35.75% loan', () => {
  const r = computeDirector({ company: june, settings: { asAt: '2027-06-01' }, transactions: split });
  const a = ap(r, '2026-06-30');
  assert.equal(gbp(a.chargeable), 20000);
  assert.equal(gbp(a.tax), 6750);
});

test('rate split: FIFO leaves the 35.75% loan charged', () => {
  const r = computeDirector({ company: june, settings: { asAt: '2027-06-01', strategy: 'fifo' }, transactions: split });
  assert.equal(gbp(ap(r, '2026-06-30').tax), 7150);
});

const cross = [tx('advance', '2026-01-10', 10000), tx('advance', '2026-05-01', 10000), tx('repayment', '2026-06-01', 10000)];
const mar = { yearEndMonth: 3, yearEndDay: 31 };

test('deadline-aware beats pure expensive-first: clear the loan whose deadline is pending', () => {
  const smart = computeDirector({ company: mar, settings: { asAt: '2027-02-01' }, transactions: cross });
  const exp = computeDirector({ company: mar, settings: { asAt: '2027-02-01', strategy: 'expensive' }, transactions: cross });
  assert.equal(gbp(ap(smart, '2026-03-31').tax), 0);
  assert.equal(gbp(ap(exp, '2026-03-31').tax), 3375);
});

test('per-repayment strategy override wins over the default', () => {
  const t = cross.map((x) => (x.type === 'repayment' ? { ...x, strategy: 'expensive' } : x));
  const r = computeDirector({ company: mar, settings: { asAt: '2027-02-01' }, transactions: t });
  assert.equal(gbp(ap(r, '2026-03-31').tax), 3375);
});

test('s458 relief: repaid after due date, claimable 9 months after end of the AP of repayment', () => {
  const r = computeDirector({
    company: { yearEndMonth: 12, yearEndDay: 31 },
    settings: { asAt: '2027-12-31' },
    transactions: [tx('advance', '2025-01-01', 10000), tx('repayment', '2026-11-01', 10000)],
  });
  assert.equal(gbp(ap(r, '2025-12-31').tax), 3375);
  assert.equal(r.reliefs.length, 1);
  assert.equal(gbp(r.reliefs[0].tax), 3375);
  assert.equal(r.reliefs[0].claimableFrom, toDay('2027-10-01'));
});

test('repayment on the last day before the due date avoids the charge; on the due date it does not', () => {
  const base = { company: { yearEndMonth: 12, yearEndDay: 31 }, settings: { asAt: '2027-01-01' } };
  const ok = computeDirector({ ...base, transactions: [tx('advance', '2025-06-01', 8000), tx('repayment', '2026-09-30', 8000)] });
  const late = computeDirector({ ...base, transactions: [tx('advance', '2025-06-01', 8000), tx('repayment', '2026-10-01', 8000)] });
  assert.equal(ap(ok, '2025-12-31').tax, 0);
  assert.equal(gbp(ap(late, '2025-12-31').tax), 2700);
});

test('drawing against an existing credit balance is not a loan', () => {
  const r = computeDirector({
    company: { yearEndMonth: 12, yearEndDay: 31 },
    settings: { asAt: '2027-01-01' },
    transactions: [tx('expenses', '2025-02-01', 3000), tx('advance', '2025-03-01', 5000)],
  });
  assert.equal(gbp(ap(r, '2025-12-31').chargeable), 2000);
  assert.equal(gbp(r.summary.balance), 2000);
});

test('write-off gives s458 relief and a warning', () => {
  const r = computeDirector({
    company: { yearEndMonth: 12, yearEndDay: 31 },
    settings: { asAt: '2028-01-01' },
    transactions: [tx('advance', '2025-01-01', 10000), tx('writeoff', '2027-01-15', 10000)],
  });
  assert.equal(gbp(r.reliefs[0].tax), 3375);
  assert.ok(r.warnings.some((w) => w.msg.includes('written off')));
});

test('planned transactions can be excluded', () => {
  const t = [tx('advance', '2025-01-01', 10000), tx('repayment', '2026-06-01', 10000, { planned: true })];
  const company = { yearEndMonth: 12, yearEndDay: 31 };
  const withP = computeDirector({ company, settings: { asAt: '2026-01-15' }, transactions: t });
  const without = computeDirector({ company, settings: { asAt: '2026-01-15', includePlanned: false }, transactions: t });
  assert.equal(ap(withP, '2025-12-31').chargeable, 0);
  assert.equal(gbp(ap(without, '2025-12-31').chargeable), 10000);
  assert.equal(without.summary.actions[0].lastDay, toDay('2026-09-30'));
});

test('planned repayment after the s455 due date is flagged', () => {
  const company = { yearEndMonth: 3, yearEndDay: 31 };
  const t = [tx('advance', '2025-06-01', 30000), tx('repayment', '2027-02-01', 30000, { planned: true })];
  const r = computeDirector({ company, settings: { asAt: '2026-12-09' }, transactions: t });
  assert.ok(r.warnings.some((w) => w.msg.includes('after their s455 due date of 1 Jan 2027') && w.msg.includes('by 31 Dec 2026')));
  const onTime = computeDirector({ company, settings: { asAt: '2026-12-09' }, transactions: [t[0], tx('repayment', '2026-12-20', 30000, { planned: true })] });
  assert.ok(!onTime.warnings.some((w) => w.msg.includes('after their s455 due date')));
});

test('dividend paid direct: no effect on the account, counted for dividend tax', () => {
  const company = { yearEndMonth: 3, yearEndDay: 31 };
  const base = [tx('advance', '2026-05-01', 20000)];
  const settings = { asAt: '2027-04-05' };
  const a = computeDirector({ company, settings, transactions: base });
  const b = computeDirector({ company, settings, transactions: [...base, tx('dividend_direct', '2026-09-01', 15000)] });
  assert.equal(b.summary.balance, a.summary.balance);
  assert.deepEqual(b.periods.map((p) => p.tax), a.periods.map((p) => p.tax));
  const y = b.bik.find((x) => x.year === 2026);
  assert.equal(y.cashAverage, a.bik.find((x) => x.year === 2026).cashAverage);
  assert.equal(y.directDividends, 1500000);
  assert.equal(y.dividends, 0);
  assert.equal(b.allocations.length, a.allocations.length);
});
