// Beneficial loan (benefit in kind) by tax year, from the actual daily account balance.
// Average ("normal") method and precise (daily) method are both calculated; HMRC uses the
// average method by default, the taxpayer can elect precise, and HMRC can require it.
import { taxYearBounds, taxYearLabel, taxYearOf, addMonths } from './dates.js';
import { ORI_RATES, CLASS_1A_RATES, BIK_THRESHOLD, rateAt } from './rates.js';
import { applyBp, formatPence } from './money.js';

const SIGN = { advance: 1, repayment: -1, expenses: -1, dividend: -1, salary: -1, writeoff: -1, interest_paid: 0, brought_forward: -1 };

function wholeTaxMonths(yearStart, from, to) {
  let n = 0;
  for (let i = 0; i < 12; i++) {
    const ms = addMonths(yearStart, i);
    const me = addMonths(yearStart, i + 1) - 1;
    if (ms >= from && me <= to) n++;
  }
  return n;
}

export function computeBik(txns, fromYear, toYear) {
  const delta = new Map();
  const interest = new Map();
  const dividends = new Map();
  const salary = new Map();
  const writeoffs = new Map();
  const add = (map, y, v) => map.set(y, (map.get(y) || 0) + v);

  for (const t of txns) {
    const s = SIGN[t.type];
    if (s) delta.set(t.day, (delta.get(t.day) || 0) + s * t.amount);
    const y = taxYearOf(t.day);
    if (t.type === 'interest_paid') add(interest, y, t.amount);
    if (t.type === 'dividend') add(dividends, y, t.amount);
    if (t.type === 'salary') add(salary, y, t.amount);
    if (t.type === 'writeoff') add(writeoffs, y, t.amount);
  }

  const results = [];
  for (let y = fromYear; y <= toYear; y++) {
    const { start, end } = taxYearBounds(y);
    let bal = 0;
    for (const [d, v] of delta) if (d < start) bal += v;
    const opening = Math.max(0, bal);
    let max = opening;
    let preciseAcc = 0;
    let oriAcc = 0;
    let firstPos = opening > 0 ? start : null;
    let firstBal = opening;
    let lastPos = null;
    for (let d = start; d <= end; d++) {
      bal += delta.get(d) || 0;
      const pos = Math.max(0, bal);
      const ori = rateAt(ORI_RATES, d).bp;
      oriAcc += ori;
      preciseAcc += pos * ori;
      if (pos > max) max = pos;
      if (pos > 0) {
        if (firstPos === null) {
          firstPos = d;
          firstBal = pos;
        }
        lastPos = d;
      }
    }
    const days = end - start + 1;
    const closing = Math.max(0, bal);
    const avgOriBp = oriAcc / days;
    const threshold = rateAt(BIK_THRESHOLD, start).pence;
    const beneficial = max > threshold;
    const precise = Math.round(preciseAcc / 10000 / 365);

    let average = 0;
    let months = 0;
    if (lastPos !== null) {
      const pStart = opening > 0 ? start : firstPos;
      const pEnd = closing > 0 ? end : lastPos;
      const openB = opening > 0 ? opening : firstBal;
      const closeB = closing > 0 ? closing : 0;
      months = wholeTaxMonths(start, pStart, pEnd);
      average = Math.round((((openB + closeB) / 2) * (avgOriBp / 10000) * months) / 12);
    }

    const paid = interest.get(y) || 0;
    const cashAverage = beneficial ? Math.max(0, average - paid) : 0;
    const cashPrecise = beneficial ? Math.max(0, precise - paid) : 0;
    const c1aBp = rateAt(CLASS_1A_RATES, start).bp;
    const label = taxYearLabel(y);
    const notes = [];
    if (beneficial) {
      if (cashPrecise > cashAverage * 1.1 + 5000) {
        notes.push({ level: 'warning', msg: `${label}: the precise method gives a higher benefit (${formatPence(cashPrecise)}) than the average method (${formatPence(cashAverage)}). HMRC can require the precise method, typically where the balance swings within the year.` });
      } else if (cashPrecise < cashAverage) {
        notes.push({ level: 'info', msg: `${label}: the precise method gives a lower benefit (${formatPence(cashPrecise)}). The director can elect to use it.` });
      }
    }
    const wo = writeoffs.get(y) || 0;
    if (wo > 0) {
      notes.push({ level: 'warning', msg: `${label}: ${formatPence(wo)} written off. The director is taxed on it as dividend income, HMRC treats it as earnings for Class 1 NIC, and the company gets no CT deduction. s458 relief is due on any s455 paid.` });
    }

    results.push({
      year: y,
      label,
      start,
      end,
      opening,
      closing,
      max,
      threshold,
      beneficial,
      avgOriBp,
      months,
      average,
      precise,
      interestPaid: paid,
      cashAverage,
      cashPrecise,
      class1ABp: c1aBp,
      class1A: applyBp(cashAverage, c1aBp),
      dividends: dividends.get(y) || 0,
      salary: salary.get(y) || 0,
      writeoffs: wo,
      notes,
    });
  }
  return results;
}
