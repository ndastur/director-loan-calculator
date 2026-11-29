// Turn imported ledger lines into calculator transactions: classify, pick a clean starting
// point with one brought-forward line, optionally condense, and check condensing changed nothing.
import { toDay, fromDay, makeDay, ymd } from '../engine/dates.js';
import { buildPeriods } from '../engine/periods.js';
import { computeDirector, TYPES } from '../engine/engine.js';

export function classify(e) {
  if (e.type) return e.type;
  if (e.direction === 'debit') return 'advance';
  const text = `${e.source} ${e.description} ${e.reference}`.toLowerCase();
  if (/dividend/.test(text)) return 'dividend';
  if (/salary|payroll|wages|bonus/.test(text)) return 'salary';
  if (/receive money|repay|refund/.test(text)) return 'repayment';
  return 'expenses';
}

const signed = (e) => (e.direction === 'debit' ? e.amount : e.direction === 'credit' ? -e.amount : 0);

// Balance (debit positive) at the end of each company year end covered by the entries.
export function yearEndBalances(entries, company) {
  if (!entries.length) return [];
  const first = toDay(entries[0].date);
  const last = toDay(entries[entries.length - 1].date);
  const { periods } = buildPeriods(company, first, last);
  return periods
    .filter((p) => p.end < last)
    .map((p) => ({
      date: fromDay(p.end),
      balance: entries.filter((e) => toDay(e.date) <= p.end).reduce((a, e) => a + signed(e), 0),
    }));
}

// Latest year end at which the account was nil or in credit: nothing before it can still be charged.
export function defaultStart(yearEnds) {
  const clean = yearEnds.filter((y) => y.balance <= 0);
  return clean.length ? clean[clean.length - 1].date : 'all';
}

function boundaries(company, firstDay, lastDay) {
  // Start a year early so the previous period's due date (which falls after its year end) is included.
  const { periods } = buildPeriods(company, firstDay - 400, lastDay);
  const days = new Set();
  for (const p of periods) {
    days.add(p.end + 1);
    days.add(p.due);
  }
  for (let y = ymd(firstDay).y - 1; y <= ymd(lastDay).y + 1; y++) days.add(makeDay(y, 4, 6));
  return [...days].sort((a, b) => a - b);
}

const BUCKET = {
  week: (d) => Math.floor((d + 3) / 7), // Monday-based weeks (day 0 is a Thursday)
  fortnight: (d) => Math.floor((d + 3) / 14),
  month: (d) => {
    const { y, m } = ymd(d);
    return y * 12 + m;
  },
};

// Same-type lines in the same bucket are combined. Advances take the earliest date and credits the
// latest, so any error makes the loan look bigger or longer, never smaller. Groups never cross a
// year end, an s455 due date or 5/6 April.
export function condense(lines, mode, company) {
  if (mode === 'none' || lines.length < 2) return lines.map((l) => ({ ...l, merged: 1 }));
  const days = lines.map((l) => toDay(l.date));
  const bounds = boundaries(company, Math.min(...days), Math.max(...days));
  const seg = (d) => bounds.filter((b) => b <= d).length;
  const groups = new Map();
  lines.forEach((l, i) => {
    const d = days[i];
    const key = l.keep ? `keep${i}` : `${l.type}|${seg(d)}|${BUCKET[mode](d)}`;
    const g = groups.get(key);
    if (!g) {
      groups.set(key, { ...l, day: d, merged: 1, notes: [l.note] });
    } else {
      g.amount += l.amount;
      g.merged += 1;
      g.notes.push(l.note);
      g.day = TYPES[l.type].sign === 1 ? Math.min(g.day, d) : Math.max(g.day, d);
    }
  });
  return [...groups.values()]
    .map((g) => ({
      type: g.type,
      date: fromDay(g.day),
      amount: g.amount,
      note: g.merged > 1 ? `${g.merged} entries combined` : g.notes[0],
      merged: g.merged,
      keep: g.keep,
    }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : TYPES[a.type].sign - TYPES[b.type].sign));
}

export function planImport(parsed, { company, start = 'auto', mode = 'none', overrides = {} }) {
  const entries = parsed.opening
    ? [{ date: fromDay(toDay(parsed.entries[0]?.date ?? '2000-01-01') - 1), source: 'Opening balance', description: 'Opening balance per export', reference: '', amount: Math.abs(parsed.opening), direction: parsed.opening > 0 ? 'debit' : 'credit' }, ...parsed.entries]
    : parsed.entries;
  const yearEnds = yearEndBalances(entries, company);
  const chosen = start === 'auto' ? defaultStart(yearEnds) : start;

  const lines = [];
  let skipped = 0;
  if (chosen !== 'all') {
    const startDay = toDay(chosen);
    const bal = entries.filter((e) => toDay(e.date) <= startDay).reduce((a, e) => a + signed(e), 0);
    skipped = entries.filter((e) => toDay(e.date) <= startDay).length;
    if (bal !== 0) {
      lines.push({
        type: bal < 0 ? 'brought_forward' : 'advance',
        date: chosen,
        amount: Math.abs(bal),
        note: `Balance brought forward at ${chosen}`,
        keep: true,
        source: 'opening',
      });
    }
  }
  entries
    .filter((e) => chosen === 'all' || e.date > chosen)
    .forEach((e, i) => {
      const id = e.uid ?? `${e.date}|${i}`;
      lines.push({
        id,
        type: overrides[id] || classify(e),
        date: e.date,
        amount: e.amount,
        note: [e.description, e.reference].filter(Boolean).join(' | ').slice(0, 120),
        source: e.source,
      });
    });

  const condensed = condense(lines, mode, company);
  return { yearEnds, start: chosen, skipped, lines, condensed, finalBalance: entries.reduce((a, e) => a + signed(e), 0) };
}

// Coarsest grouping that leaves s455 and the £10,000 threshold unchanged.
export function autoCondense(lines, company, settings) {
  for (const mode of ['month', 'fortnight', 'week']) {
    const condensed = condense(lines, mode, company);
    const check = verifyCondensing(lines, condensed, company, settings);
    if (check.same) return { mode, condensed, check };
  }
  return { mode: 'none', condensed: condense(lines, 'none', company), check: { same: true, diffs: [] } };
}

// Re-run the calculator on full and condensed lines and report anything that differs.
export function verifyCondensing(full, condensed, company, settings) {
  if (full.length === condensed.length) return { same: true, diffs: [] };
  const run = (lines) => computeDirector({ company, settings: { ...settings, includePlanned: true }, transactions: lines.map((l, i) => ({ id: `v${i}`, ...l })) });
  const a = run(full);
  const b = run(condensed);
  const diffs = [];
  const byEnd = new Map(b.periods.map((p) => [p.end, p]));
  for (const p of a.periods) {
    const q = byEnd.get(p.end);
    const tax = q ? q.tax : 0;
    if (p.tax !== tax) diffs.push({ kind: 's455', label: `Period to ${fromDay(p.end)}`, full: p.tax, condensed: tax });
  }
  const years = new Map(b.bik.map((y) => [y.year, y]));
  for (const y of a.bik) {
    const z = years.get(y.year);
    if (!z) continue;
    if (y.beneficial !== z.beneficial) diffs.push({ kind: 'threshold', label: `${y.label} £10,000 threshold`, full: y.beneficial, condensed: z.beneficial });
    else if (y.cashAverage !== z.cashAverage) diffs.push({ kind: 'bik', label: `${y.label} benefit in kind`, full: y.cashAverage, condensed: z.cashAverage });
  }
  const material = diffs.filter((d) => d.kind !== 'bik');
  return { same: material.length === 0, diffs };
}
