// Rows pasted from a spreadsheet: date, amount, type (optional), note (optional).
// Tab separated (as copied from Excel or Numbers) or comma separated.
// Positive amounts are advances and negative amounts repayments, unless a type is given.
import { parseDateInput } from '../ui/parseDate.js';
import { toPence } from '../engine/money.js';

const KEYWORDS = [
  [/brought|opening/, 'brought_forward'],
  [/div/, 'dividend'],
  [/salary|bonus|wage|payroll/, 'salary'],
  [/write|release/, 'writeoff'],
  [/interest/, 'interest_paid'],
  [/expense|cost|paid personally/, 'expenses'],
  [/repay|refund|credit/, 'repayment'],
  [/advance|draw|loan|debit/, 'advance'],
];

export function typeFromText(text) {
  const t = String(text || '').toLowerCase();
  for (const [re, type] of KEYWORDS) if (re.test(t)) return type;
  return null;
}

export function parsePasted(text) {
  const entries = [];
  const errors = [];
  const lines = String(text).split(/\r?\n/);
  lines.forEach((line, n) => {
    if (!line.trim()) return;
    const cells = (line.includes('\t') ? line.split('\t') : line.split(',')).map((c) => c.trim());
    const date = parseDateInput(cells[0]);
    if (!date) {
      if (entries.length === 0 && errors.length === 0) return; // header row
      errors.push(`Line ${n + 1}: "${cells[0]}" is not a date`);
      return;
    }
    let pence;
    try {
      pence = toPence(cells[1] ?? '');
    } catch {
      errors.push(`Line ${n + 1}: "${cells[1] ?? ''}" is not an amount`);
      return;
    }
    if (pence === 0) return;
    const type = typeFromText(cells[2]) || (pence > 0 ? 'advance' : 'repayment');
    const direction = type === 'interest_paid' ? 'none' : type === 'advance' ? 'debit' : 'credit';
    entries.push({
      uid: `p${n}`,
      date,
      source: 'Pasted',
      description: cells.slice(3).join(', '),
      reference: '',
      amount: Math.abs(pence),
      direction,
      type,
    });
  });
  entries.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { entries, opening: 0, closing: null, account: null, errors };
}
