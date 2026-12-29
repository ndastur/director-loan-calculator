// Director's loan account engine.
//
// Model: every advance becomes a "lot" carrying the s455 rate for its date and the accounting
// period (AP) it was made in. Credits to the account are allocated to lots. The s455 charge
// for an AP is the amount of that AP's lots still outstanding on the CT due date.
// Bed and breakfasting (CTA 2010 s464C) is applied by matching qualifying repayments to new
// loans before normal allocation, so a matched repayment relieves the new loan, not the old.

import { toDay, todayIso, formatDay, taxYearOf } from './dates.js';
import { applyBp, formatPence } from './money.js';
import { S455_RATES, BNB, rateAt } from './rates.js';
import { buildPeriods, periodIndexOf } from './periods.js';
import { computeBik } from './bik.js';

export const TYPES = {
  advance: { label: 'Advance to director', sign: 1 },
  repayment: { label: 'Repayment by director', sign: -1, bnb: true },
  expenses: { label: 'Expenses or other credit', sign: -1, bnb: true },
  dividend: { label: 'Dividend credited', sign: -1 },
  // Paid straight to the director: no effect on the account, kept for the dividend tax figures.
  dividend_direct: { label: 'Dividend paid direct (not via loan account)', sign: 0 },
  salary: { label: 'Salary or bonus credited', sign: -1 },
  writeoff: { label: 'Loan written off', sign: -1 },
  interest_paid: { label: 'Interest paid to company', sign: 0 },
  brought_forward: { label: 'Balance brought forward (owed to director)', sign: -1 },
};

export const STRATEGIES = {
  smart: 'Deadline-aware: clear loans with a pending s455 deadline first, then the highest rate',
  expensive: 'Highest s455 rate first, then oldest',
  fifo: 'Oldest first (FIFO)',
};

const sum = (arr) => arr.reduce((a, b) => a + b, 0);

function sortLots(lots, strategy, day, periods) {
  const pending = (l) => {
    const p = periods[l.ap];
    return p.end < day && p.due > day;
  };
  lots.sort((a, b) => {
    if (strategy === 'fifo') return a.day - b.day || a.id - b.id;
    if (strategy === 'smart') {
      const pa = pending(a) ? 0 : 1;
      const pb = pending(b) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      if (pa === 0 && periods[a.ap].due !== periods[b.ap].due) return periods[a.ap].due - periods[b.ap].due;
    }
    return b.bp - a.bp || a.day - b.day || a.id - b.id;
  });
}

export function computeDirector({ company, settings = {}, transactions }) {
  const asAt = toDay(settings.asAt || todayIso());
  const defaultStrategy = settings.strategy || 'smart';
  const warnings = [];
  const warn = (level, msg, txnId) => warnings.push({ level, msg, txnId });

  const raw = transactions
    .filter((t) => settings.includePlanned !== false || !t.planned)
    .filter((t) => TYPES[t.type] && t.amount > 0)
    .map((t, seq) => ({ ...t, day: toDay(t.date), seq }))
    .sort((a, b) => a.day - b.day || a.seq - b.seq);

  const firstDay = raw.length ? raw[0].day : asAt;
  const lastDay = raw.length ? raw[raw.length - 1].day : asAt;
  const { periods, warnings: periodWarnings } = buildPeriods(company, Math.min(firstDay, asAt), Math.max(asAt, lastDay));
  periodWarnings.forEach((m) => warn('info', m));

  const txns = [];
  for (const t of raw) {
    t.ap = periodIndexOf(periods, t.day);
    if (t.ap < 0) {
      warn('error', `Transaction on ${formatDay(t.day)} falls outside the accounting periods and has been ignored.`, t.id);
      continue;
    }
    t.idx = txns.length;
    txns.push(t);
  }

  // Actual account balance (positive = director owes the company) immediately before each txn.
  let running = 0;
  for (const t of txns) {
    t.balBefore = running;
    running += TYPES[t.type].sign * t.amount;
    t.balAfter = running;
  }

  // ---- Bed and breakfasting matching ----
  const advances = txns.filter((t) => t.type === 'advance');
  const eligible = txns.filter((t) => TYPES[t.type].bnb);
  const capacity = new Map(advances.map((a) => [a, a.amount]));
  const matchedOut = new Map();
  const matchedIn = new Map();
  const matches = [];

  // A repayment can only be re-matched to a new loan made in a later AP than a loan it would repay.
  const hasEarlierLoan = (rep, loan) =>
    rep.balBefore > 0 && advances.some((a) => a.idx < rep.idx && a.ap < loan.ap);

  const record = (rep, loan, amount, rule) => {
    matches.push({ rep, loan, amount, rule });
    capacity.set(loan, capacity.get(loan) - amount);
    matchedOut.set(rep, (matchedOut.get(rep) || 0) + amount);
    matchedIn.set(loan, (matchedIn.get(loan) || 0) + amount);
  };

  // 30-day rule takes priority (s464C(1)).
  const W = BNB.windowDays - 1;
  for (const r of eligible) {
    const near = (t) => Math.abs(t.day - r.day) <= W;
    if (sum(eligible.filter(near).map((x) => x.amount)) < BNB.minRepayments) continue;
    const loans = advances.filter((l) => near(l) && hasEarlierLoan(r, l));
    if (sum(loans.map((l) => l.amount)) < BNB.minNewLoans) continue;
    let rem = r.amount - (matchedOut.get(r) || 0);
    for (const l of loans) {
      const m = Math.min(capacity.get(l), rem);
      if (m <= 0) continue;
      record(r, l, m, '30-day rule');
      rem -= m;
    }
  }

  // Arrangements rule (s464C(3)): needs intent, so it is applied only where the user flags it.
  for (const r of eligible) {
    const rem0 = r.amount - (matchedOut.get(r) || 0);
    const later = advances.filter((l) => l.idx > r.idx && hasEarlierLoan(r, l) && capacity.get(l) > 0);
    if (r.arrangements) {
      if (rem0 <= 0) continue;
      if (r.balBefore < BNB.arrangementsMinOutstanding) {
        warn('info', `Arrangements flagged on the ${formatDay(r.day)} repayment, but less than £15,000 was outstanding before it, so the arrangements rule cannot apply.`, r.id);
        continue;
      }
      if (sum(later.map((l) => capacity.get(l))) < BNB.minNewLoans) {
        warn('info', `Arrangements flagged on the ${formatDay(r.day)} repayment, but there are not £5,000 of later new loans to match it to.`, r.id);
        continue;
      }
      let rem = rem0;
      for (const l of later) {
        const m = Math.min(capacity.get(l), rem);
        if (m <= 0) continue;
        record(r, l, m, 'arrangements rule');
        rem -= m;
      }
    } else if (rem0 > 0 && r.balBefore >= BNB.arrangementsMinOutstanding) {
      const redraws = later.filter((l) => l.day > r.day + W && l.day <= r.day + 365);
      const total = sum(redraws.map((l) => l.amount));
      if (total >= BNB.minNewLoans) {
        warn('warning', `Repayment on ${formatDay(r.day)} was followed by ${formatPence(total)} of new loans within a year while at least £15,000 was outstanding. If you intended to redraw when you repaid, the arrangements rule applies: tick "arrangements" on that repayment.`, r.id);
      }
    }
  }

  // ---- Allocation pass ----
  const lots = [];
  const lotOf = new Map();
  const free = (l) => l.amount - l.matchedTotal - l.normal;
  let creditPool = 0;
  const allocations = [];

  for (const t of txns) {
    if (t.type === 'advance') {
      const mIn = matchedIn.get(t) || 0;
      const offset = Math.min(creditPool, t.amount - mIn);
      creditPool -= offset;
      const lot = {
        id: lots.length,
        txn: t,
        day: t.day,
        ap: t.ap,
        bp: rateAt(S455_RATES, t.day).bp,
        amount: t.amount - offset,
        offset,
        matchedTotal: mIn,
        normal: 0,
        reductions: [],
      };
      for (const m of matches) {
        if (m.loan === t && m.rep.idx < t.idx) {
          lot.reductions.push({ day: t.day, amount: m.amount, kind: 'bnb', rule: m.rule, by: m.rep });
        }
      }
      lots.push(lot);
      lotOf.set(t, lot);
      if (offset > 0) allocations.push({ txn: t, offset, parts: [], toCredit: 0 });
      continue;
    }
    if (TYPES[t.type].sign !== -1) continue;

    const entry = { txn: t, parts: [], toCredit: 0 };
    let rem = t.amount;
    for (const m of matches) {
      if (m.rep !== t) continue;
      rem -= m.amount;
      if (m.loan.idx < t.idx) {
        lotOf.get(m.loan).reductions.push({ day: t.day, amount: m.amount, kind: 'bnb', rule: m.rule, by: t });
      }
      entry.parts.push({ loan: m.loan, amount: m.amount, bnb: m.rule });
    }
    const strategy = t.strategy && t.strategy !== 'default' ? t.strategy : defaultStrategy;
    const open = lots.filter((l) => free(l) > 0);
    sortLots(open, strategy, t.day, periods);
    for (const l of open) {
      if (rem <= 0) break;
      const a = Math.min(free(l), rem);
      l.normal += a;
      l.reductions.push({ day: t.day, amount: a, kind: t.type, by: t });
      entry.parts.push({ loan: l.txn, amount: a });
      rem -= a;
    }
    if (rem > 0) {
      if (t.type === 'writeoff') {
        warn('warning', `Write-off on ${formatDay(t.day)} exceeds the loans outstanding by ${formatPence(rem)}; the excess is ignored.`, t.id);
      } else {
        creditPool += rem;
        entry.toCredit = rem;
      }
    }
    entry.strategy = strategy;
    allocations.push(entry);
  }

  const outstanding = (lot, day) => lot.amount - sum(lot.reductions.filter((r) => r.day < day).map((r) => r.amount));

  // ---- s455 per AP ----
  const apResults = periods.map((p) => {
    const apLots = lots.filter((l) => l.ap === p.index);
    const bands = new Map();
    for (const l of apLots) {
      const atEnd = outstanding(l, p.end + 1);
      const atDue = outstanding(l, p.due);
      const b = bands.get(l.bp) || { bp: l.bp, advanced: 0, atEnd: 0, repaidInWindow: 0, chargeable: 0, tax: 0 };
      b.advanced += l.amount;
      b.atEnd += atEnd;
      b.repaidInWindow += atEnd - atDue;
      b.chargeable += atDue;
      bands.set(l.bp, b);
    }
    // s455 is charged on the total outstanding at each rate, so round once per rate band.
    const rows = [...bands.values()].map((b) => ({ ...b, tax: applyBp(b.chargeable, b.bp) })).sort((a, b) => a.bp - b.bp);
    const status = asAt >= p.due ? 'charged' : asAt > p.end ? 'window' : 'open';
    return {
      ...p,
      status,
      bands: rows,
      advanced: sum(rows.map((r) => r.advanced)),
      atEnd: sum(rows.map((r) => r.atEnd)),
      repaidInWindow: sum(rows.map((r) => r.repaidInWindow)),
      chargeable: sum(rows.map((r) => r.chargeable)),
      tax: sum(rows.map((r) => r.tax)),
      reliefs: [],
    };
  });

  // ---- s458 relief: repayments, releases or write-offs after the due date ----
  const reliefs = [];
  for (const l of lots) {
    const due = periods[l.ap].due;
    for (const r of l.reductions) {
      if (r.day < due) continue;
      const claimAp = periodIndexOf(periods, r.day);
      const item = {
        loanDay: l.day,
        loanAp: l.ap,
        day: r.day,
        amount: r.amount,
        bp: l.bp,
        tax: applyBp(r.amount, l.bp),
        kind: r.kind,
        claimAp,
        claimableFrom: periods[claimAp].due,
      };
      reliefs.push(item);
      apResults[claimAp].reliefs.push(item);
    }
  }

  // Planned credits that land on or after the s455 due date: the charge still arises and is
  // only reclaimed later, which is easy to miss when modelling.
  const lateByTxn = new Map();
  for (const l of lots) {
    const due = periods[l.ap].due;
    for (const r of l.reductions) {
      if (r.day < due || !r.by?.planned) continue;
      const key = `${r.by.id}|${due}`;
      const e = lateByTxn.get(key) || { txn: r.by, due, amount: 0 };
      e.amount += r.amount;
      lateByTxn.set(key, e);
    }
  }
  for (const e of lateByTxn.values()) {
    if (e.due <= asAt) continue; // charge already fixed: a later credit is how relief is obtained
    warn('warning', `Planned ${TYPES[e.txn.type].label.toLowerCase()} on ${formatDay(e.txn.day)} clears ${formatPence(e.amount)} of loans after their s455 due date of ${formatDay(e.due)}. The s455 is still payable and is reclaimed later as s458 relief. To avoid it, the credit must be made by ${formatDay(e.due - 1)}.`, e.txn.id);
  }

  // ---- Position as at ----
  const charged = sum(apResults.filter((a) => a.status === 'charged').map((a) => a.tax));
  const reliefAvailable = sum(reliefs.filter((r) => r.claimableFrom <= asAt).map((r) => r.tax));
  const reliefPending = sum(reliefs.filter((r) => r.claimableFrom > asAt).map((r) => r.tax));
  const balanceAt = (day) => {
    let b = 0;
    for (const t of txns) if (t.day <= day) b += TYPES[t.type].sign * t.amount;
    return b;
  };

  const actions = apResults
    .filter((a) => a.status !== 'charged' && a.chargeable > 0)
    .map((a) => ({
      ap: a.index,
      lastDay: a.due - 1,
      amount: a.chargeable,
      tax: a.tax,
      status: a.status,
    }));

  if (txns.some((t) => t.balAfter < 0)) {
    warn('info', 'The account is in credit at some point. If the company pays the director interest on a credit balance, it must deduct basic rate tax and file a CT61 return.');
  }
  if (matches.length) {
    for (const m of matches) {
      warn('warning', `${formatPence(m.amount)} of the ${formatDay(m.rep.day)} repayment is matched to the ${formatDay(m.loan.day)} new loan under the ${m.rule}, so it does not relieve the earlier loan.`, m.rep.id);
    }
  }

  const fromYear = txns.length ? taxYearOf(txns[0].day) : taxYearOf(asAt);
  const toYear = Math.max(taxYearOf(asAt), txns.length ? taxYearOf(lastDay) : fromYear);
  const bik = computeBik(txns, fromYear, toYear);
  bik.forEach((y) => y.notes.forEach((n) => warn(n.level, n.msg)));

  return {
    asAt,
    periods: apResults,
    lots: lots.map((l) => ({
      id: l.id,
      day: l.day,
      ap: l.ap,
      bp: l.bp,
      amount: l.amount,
      offset: l.offset,
      outstandingAsAt: outstanding(l, asAt + 1),
      txnId: l.txn.id,
    })),
    allocations: allocations.map((a) => ({
      txnId: a.txn.id,
      day: a.txn.day,
      type: a.txn.type,
      amount: a.txn.amount,
      strategy: a.strategy,
      offset: a.offset || 0,
      toCredit: a.toCredit,
      parts: a.parts.map((p) => ({ loanDay: p.loan.day, loanId: p.loan.id, amount: p.amount, bnb: p.bnb || null, bp: rateAt(S455_RATES, p.loan.day).bp })),
    })),
    matches: matches.map((m) => ({ repDay: m.rep.day, loanDay: m.loan.day, amount: m.amount, rule: m.rule })),
    reliefs,
    ledger: txns.map((t) => ({ id: t.id, day: t.day, type: t.type, amount: t.amount, balance: t.balAfter, ap: t.ap, note: t.note || '', planned: !!t.planned, arrangements: !!t.arrangements, forYear: Number.isInteger(t.forYear) ? t.forYear : null })),
    bik,
    summary: {
      balance: balanceAt(asAt),
      s455Charged: charged,
      reliefAvailable,
      reliefPending,
      netS455Held: charged - sum(reliefs.filter((r) => r.claimableFrom <= asAt).map((r) => r.tax)),
      actions,
    },
    warnings,
  };
}
