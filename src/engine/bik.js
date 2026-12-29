// Beneficial loan (benefit in kind) by tax year, from the actual daily account balance.
// Average ("normal") method and precise (daily) method are both calculated; HMRC uses the
// average method by default, the taxpayer can elect precise, and HMRC can require it.
import { taxYearBounds, taxYearLabel, taxYearOf, addMonths, formatDay } from './dates.js';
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
  const directDividends = new Map();
  const salary = new Map();
  const writeoffs = new Map();
  const late = [];
  const add = (map, y, v) => map.set(y, (map.get(y) || 0) + v);

  for (const t of txns) {
    const s = SIGN[t.type];
    if (s) delta.set(t.day, (delta.get(t.day) || 0) + s * t.amount);
    const y = taxYearOf(t.day);
    if (t.type === 'interest_paid') {
      // Counts for the year it is paid for (s175(3)(b) ITEPA 2003), not necessarily the year paid in.
      const forYear = Number.isInteger(t.forYear) ? t.forYear : y;
      add(interest, forYear, t.amount);
      if (forYear < y) late.push({ day: t.day, amount: t.amount, forYear });
    }
    if (t.type === 'dividend') add(dividends, y, t.amount);
    if (t.type === 'dividend_direct') add(directDividends, y, t.amount);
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
    // No benefit if interest paid for the year at least equals interest at the official rate.
    const coveredByInterest = beneficial && paid > 0 && cashAverage === 0;
    if (beneficial && paid > 0) {
      if (coveredByInterest) {
        notes.push({ level: 'info', msg: `${label}: interest paid (${formatPence(paid)}) is at least the official rate interest (${formatPence(average)}), so there is no taxable benefit and no Class 1A NIC.` });
      } else {
        notes.push({ level: 'info', msg: `${label}: interest paid (${formatPence(paid)}) is below the official rate interest (${formatPence(average)}). A further ${formatPence(cashAverage)} paid for the year would remove the benefit.` });
      }
    }
    if (coveredByInterest && cashPrecise > 0) {
      notes.push({ level: 'warning', msg: `${label}: interest paid covers the average method but not the precise method (${formatPence(precise)}). If HMRC requires the precise method, a benefit of ${formatPence(cashPrecise)} remains.` });
    }
    if (beneficial && !coveredByInterest) {
      if (cashPrecise > cashAverage * 1.1 + 5000) {
        notes.push({ level: 'warning', msg: `${label}: the precise method gives a higher benefit (${formatPence(cashPrecise)}) than the average method (${formatPence(cashAverage)}). HMRC can require the precise method, typically where the balance swings within the year.` });
      } else if (cashPrecise < cashAverage) {
        notes.push({ level: 'info', msg: `${label}: the precise method gives a lower benefit (${formatPence(cashPrecise)}). The director can elect to use it.` });
      }
    }
    for (const l of late.filter((x) => x.forYear === y)) {
      notes.push({ level: 'info', msg: `${label}: interest of ${formatPence(l.amount)} paid on ${formatDay(l.day)} is counted for this year. That only works if the loan terms required interest during ${label}; an agreement made after the year end does not count. If the tax for that year is already settled, the director can claim a recalculation under ITEPA 2003 s191.` });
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
      coveredByInterest,
      class1ABp: c1aBp,
      class1A: applyBp(cashAverage, c1aBp),
      dividends: dividends.get(y) || 0,
      directDividends: directDividends.get(y) || 0,
      salary: salary.get(y) || 0,
      writeoffs: wo,
      notes,
    });
  }
  return results;
}
