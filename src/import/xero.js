// Parse Xero's "Account Transactions" report (exported to Excel) for a single account.
// Debit = owed by the director (advance), credit = owed to the director.
import { parseDateInput } from '../ui/parseDate.js';

const norm = (v) => String(v ?? '').trim().toLowerCase();
const pence = (v) => Math.round((Number(v) || 0) * 100);

function toIso(v) {
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000).toISOString().slice(0, 10);
  }
  if (typeof v === 'string') return parseDateInput(v);
  return null;
}

export function parseXeroAccountTransactions(rows) {
  const hi = rows.findIndex(
    (r) => norm(r[0]) === 'date' && r.some((c) => norm(c).startsWith('debit')) && r.some((c) => norm(c).startsWith('credit')),
  );
  if (hi < 0) {
    throw new Error("This doesn't look like a Xero Account Transactions export: no Date, Debit and Credit columns found.");
  }
  const head = rows[hi].map(norm);
  const col = (name) => head.findIndex((h) => h.startsWith(name));
  const c = { source: col('source'), desc: col('description'), ref: col('reference'), debit: col('debit'), credit: col('credit') };

  const entries = [];
  const accounts = [];
  let opening = 0;
  let closing = null;
  for (const r of rows.slice(hi + 1)) {
    const first = r[0];
    const date = toIso(first);
    const net = pence(r[c.debit]) - pence(r[c.credit]);
    if (date) {
      if (net === 0) continue;
      entries.push({
        uid: `x${entries.length}`,
        date,
        source: String(r[c.source] ?? ''),
        description: String(r[c.desc] ?? ''),
        reference: String(r[c.ref] ?? ''),
        amount: Math.abs(net),
        direction: net > 0 ? 'debit' : 'credit',
      });
    } else if (norm(first) === 'opening balance') {
      opening += net;
    } else if (norm(first) === 'closing balance') {
      closing = (closing ?? 0) + net;
    } else if (typeof first === 'string' && first.trim() && !norm(first).startsWith('total')) {
      accounts.push(first.trim());
    }
  }
  if (accounts.length > 1) {
    throw new Error(`The export covers more than one account (${accounts.join(', ')}). Run the report for the Directors' Loan Account only.`);
  }
  entries.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { account: accounts[0] || null, entries, opening, closing };
}
