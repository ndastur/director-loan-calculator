import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readXlsxRows } from '../src/import/xlsx.js';
import { parseXeroAccountTransactions } from '../src/import/xero.js';
import { planImport, condense, classify, autoCondense, verifyCondensing } from '../src/import/plan.js';
import { computeDirector } from '../src/engine/engine.js';

const company = { yearEndMonth: 3, yearEndDay: 31 };
const settings = { asAt: '2026-11-29', strategy: 'smart' };

async function fixture() {
  const buf = readFileSync(new URL('./fixtures/xero-account-transactions.xlsx', import.meta.url));
  const rows = await readXlsxRows(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  return parseXeroAccountTransactions(rows);
}

test('reads a Xero Account Transactions export', async () => {
  const p = await fixture();
  assert.equal(p.account, "Directors' Loan Account");
  assert.equal(p.entries.length, 12);
  assert.deepEqual(p.entries[0], { uid: 'x0', date: '2023-06-01', source: 'Spend Money', description: 'Director - Drawings', reference: '', amount: 300000, direction: 'debit' });
  assert.equal(p.entries.at(-1).date, '2026-02-01');
});

test('rejects a file that is not an Account Transactions report', () => {
  assert.throws(() => parseXeroAccountTransactions([['Hello'], ['Date', 'Actual']]), /Account Transactions/);
});

test('starts from the latest year end in credit, with one brought-forward line', async () => {
  const plan = planImport(await fixture(), { company });
  assert.equal(plan.start, '2024-03-31');
  assert.equal(plan.skipped, 2);
  assert.deepEqual(
    { type: plan.lines[0].type, date: plan.lines[0].date, amount: plan.lines[0].amount },
    { type: 'brought_forward', date: '2024-03-31', amount: 200000 },
  );
  assert.equal(plan.finalBalance, -163750);
});

test('imported lines reproduce the ledger balance', async () => {
  const plan = planImport(await fixture(), { company });
  const r = computeDirector({ company, settings, transactions: plan.lines.map((l, i) => ({ id: `i${i}`, ...l })) });
  assert.equal(r.summary.balance, -163750);
});

test('classification from Xero source and description', () => {
  const c = (direction, source, description) => classify({ direction, source, description, reference: '' });
  assert.equal(c('debit', 'Spend Money', 'Director'), 'advance');
  assert.equal(c('credit', 'Manual Journal', 'Dividend - Dividend'), 'dividend');
  assert.equal(c('credit', 'Manual Journal', 'Salary - net pay'), 'salary');
  assert.equal(c('credit', 'Receive Money', 'Director'), 'repayment');
  assert.equal(c('credit', 'Payable Payment', 'Payment: Office Rent'), 'expenses');
  assert.equal(c('credit', 'Manual Journal', 'Trivial Benefits'), 'expenses');
});

test('overrides change a line type', async () => {
  const base = planImport(await fixture(), { company });
  const rent = base.lines.find((l) => l.note.startsWith('Payment: Office Rent'));
  const plan = planImport(await fixture(), { company, overrides: { [rent.id]: 'repayment' } });
  assert.equal(plan.lines.find((l) => l.id === rent.id).type, 'repayment');
});

test('condensing: advances take the earliest date, credits the latest', () => {
  const lines = [
    { type: 'advance', date: '2026-07-06', amount: 100, note: 'a' },
    { type: 'advance', date: '2026-07-08', amount: 200, note: 'b' },
    { type: 'repayment', date: '2026-07-06', amount: 50, note: 'c' },
    { type: 'repayment', date: '2026-07-10', amount: 50, note: 'd' },
  ];
  const out = condense(lines, 'week', company);
  assert.deepEqual(out.map((l) => [l.type, l.date, l.amount, l.merged]), [
    ['advance', '2026-07-06', 300, 2],
    ['repayment', '2026-07-10', 100, 2],
  ]);
});

test('condensing never crosses an s455 due date, year end or 5 April', () => {
  const reps = (a, b) => [
    { type: 'repayment', date: a, amount: 100, note: '' },
    { type: 'repayment', date: b, amount: 100, note: '' },
  ];
  assert.equal(condense(reps('2026-12-29', '2027-01-01'), 'week', company).length, 2); // due date 1 Jan 2027
  assert.equal(condense(reps('2026-03-30', '2026-04-01'), 'week', company).length, 2); // year end 31 Mar
  assert.equal(condense(reps('2026-04-05', '2026-04-06'), 'week', company).length, 2); // tax year
  assert.equal(condense(reps('2026-12-21', '2026-12-23'), 'week', company).length, 1);
});

test('verification spots a condensing that would change the £10,000 threshold', () => {
  const lines = [
    { type: 'advance', date: '2026-07-01', amount: 600000, note: '' },
    { type: 'repayment', date: '2026-07-02', amount: 500000, note: '' },
    { type: 'advance', date: '2026-07-20', amount: 600000, note: '' },
  ];
  const monthly = condense(lines, 'month', company);
  const check = verifyCondensing(lines, monthly, company, settings);
  assert.equal(check.same, false);
  assert.ok(check.diffs.some((d) => d.kind === 'threshold'));
  assert.notEqual(autoCondense(lines, company, settings).mode, 'month');
});

import { parsePasted } from '../src/import/paste.js';

test('pasted rows: header skipped, signs and type words honoured', () => {
  const text = 'Date\tAmount\tType\tNote\n1/5/25\t1,000\t\tCar\n3 May 25\t-250\n10/5/25\t2400\tDividend\tInterim\n12/5/25\tabc\n';
  const p = parsePasted(text);
  assert.deepEqual(p.entries.map((e) => [e.date, e.type, e.amount, e.direction]), [
    ['2025-05-01', 'advance', 100000, 'debit'],
    ['2025-05-03', 'repayment', 25000, 'credit'],
    ['2025-05-10', 'dividend', 240000, 'credit'],
  ]);
  assert.equal(p.errors.length, 1);
});

test('pasted rows flow through the same import plan', () => {
  const p = parsePasted('1/5/25,1000\n1/6/25,-400');
  const plan = planImport(p, { company, start: 'all' });
  assert.deepEqual(plan.lines.map((l) => l.type), ['advance', 'repayment']);
  assert.equal(plan.finalBalance, 60000);
});
