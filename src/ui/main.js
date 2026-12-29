import '../style.css';
import { computeDirector, TYPES, STRATEGIES } from '../engine/engine.js';
import { dividendTaxEstimate, loanCarryingCost } from '../engine/divtax.js';
import { formatPence, toPence, formatBp } from '../engine/money.js';
import { formatDay, todayIso, toDay, daysInMonth, taxYearOf, taxYearLabel } from '../engine/dates.js';
import { S455_RATES, ORI_RATES, CLASS_1A_RATES } from '../engine/rates.js';
import { validYearEnd } from '../engine/periods.js';
import { load, save, newId, defaultState, exampleState } from './state.js';
import { parseDateInput } from './parseDate.js';
import { openImportDialog } from './importDialog.js';
import { openRestoreDialog } from './restoreDialog.js';

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

let state = load();
let editingId = null;
let confirming = false; // editing a planned entry to record what actually happened
let draft = blankDraft();

const app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (p) => formatPence(p);
const day = (d) => formatDay(d);
const pounds = (p) => `£${(p / 100).toLocaleString('en-GB')}`; // whole-pound thresholds

function blankDraft() {
  return { type: 'advance', date: formatDay(toDay(todayIso())), amount: '', note: '', arrangements: false, strategy: 'default', planned: false, forYear: '' };
}

function longDate(iso) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

// Text box that accepts 1/5/25, 1 May 25, 010525, today, etc. with a live preview of what it understood.
function dateField({ label, attrs, value, blankText = '', hint = '' }) {
  const iso = parseDateInput(value);
  const preview = !String(value).trim() ? blankText : iso ? longDate(iso) : 'Not a date yet';
  return `<label>${label}<input ${attrs} value="${esc(value)}" inputmode="text" autocomplete="off" spellcheck="false" placeholder="e.g. 1/5/25 or 1 May 25" data-datefield data-blank="${esc(blankText)}">
    <small class="preview ${String(value).trim() && !iso ? 'bad' : ''}">${esc(preview)}</small>${hint ? `<small>${hint}</small>` : ''}</label>`;
}

function updatePreview(input) {
  const out = input.parentElement.querySelector('.preview');
  if (!out) return;
  const v = input.value.trim();
  const iso = parseDateInput(v);
  out.textContent = !v ? input.dataset.blank : iso ? longDate(iso) : 'Not a date yet';
  out.classList.toggle('bad', !!v && !iso);
}

function commit() {
  save(state);
  render();
}

function companyReady() {
  return validYearEnd(state.company);
}

// ---------- Rendering ----------

function render() {
  app.innerHTML = `
    ${header()}
    ${setup()}
    ${companyReady() ? workspace() : `<p class="empty">Set the company year end to begin, or load the example.</p>`}
    <footer class="foot">
      <p class="disclaimer"><strong>Not financial, tax, accounting or legal advice.</strong> This is a personal project provided as is, with no warranty. The calculations may be incomplete, out of date or wrong. <strong>Do not rely on it for financial decisions.</strong> Have any figures checked by a qualified accountant or tax adviser before you act on them, file a return, declare a dividend or repay a loan.</p>
      <p>Based on CTA 2010 s455, s458 and s464C and the ITEPA 2003 beneficial loan rules as understood in November 2026. Data is stored only in this browser.</p>
    </footer>`;
}

function header() {
  return `
    <header class="top">
      <div>
        <h1>Director's loan account calculator</h1>
        <p class="sub">UK close companies: s455, s458 relief, bed and breakfasting, beneficial loans</p>
      </div>
      <div class="actions no-print">
        <button data-act="bulk" class="primary">Bulk import</button>
        <button data-act="example">Load example</button>
        <button data-act="export">Backup</button>
        <button data-act="restore">Restore</button>
        <button data-act="print">Print</button>
        <button data-act="reset" class="danger">Clear all</button>
      </div>
    </header>`;
}

function setup() {
  const c = state.company;
  const s = state.settings;
  const opts = Object.entries(STRATEGIES).map(([k, v]) => `<option value="${k}" ${s.strategy === k ? 'selected' : ''}>${esc(v)}</option>`).join('');
  return `
    <section class="card setup">
      <div class="grid4">
        <label>Company name<input data-company="name" value="${esc(c.name)}" placeholder="Optional"></label>
        <label>Year end month<select data-company="yearEndMonth">
          <option value="">Select</option>
          ${MONTH_NAMES.map((n, i) => `<option value="${i + 1}" ${Number(c.yearEndMonth) === i + 1 ? 'selected' : ''}>${n}</option>`).join('')}
        </select></label>
        <label>Year end day<select data-company="yearEndDay" ${c.yearEndMonth ? '' : 'disabled'}>
          ${c.yearEndMonth ? Array.from({ length: daysInMonth(2023, Number(c.yearEndMonth)) }, (_, i) => `<option value="${i + 1}" ${Number(c.yearEndDay) === i + 1 ? 'selected' : ''}>${i + 1}</option>`).join('') : '<option>Pick month first</option>'}
        </select><small>Accounting periods are the 12 months to this date each year</small></label>
        ${dateField({ label: 'Position as at', attrs: 'data-setting="asAt"', value: s.asAt ? formatDay(toDay(s.asAt)) : '', blankText: 'Today' })}
      </div>
      <div class="grid2">
        <label>Repayment allocation<select data-setting="strategy">${opts}</select>
          <small>Record the allocation in the ledger or a board minute when each repayment is made.</small></label>
        <label class="check"><input type="checkbox" data-setting="includePlanned" ${s.includePlanned ? 'checked' : ''}> Include planned transactions</label>
      </div>
    </section>`;
}

function workspace() {
  const director = state.directors.find((d) => d.id === state.activeDirector) || state.directors[0];
  const txns = state.transactions.filter((t) => t.directorId === director.id);
  let result;
  let actual = null;
  let error = null;
  try {
    result = computeDirector({ company: state.company, settings: state.settings, transactions: txns });
    if (state.settings.includePlanned && txns.some((t) => t.planned)) {
      actual = computeDirector({ company: state.company, settings: { ...state.settings, includePlanned: false }, transactions: txns });
    }
  } catch (e) {
    error = e.message;
  }
  const tabs = state.directors
    .map((d) => `<button class="tab ${d.id === director.id ? 'on' : ''}" data-act="director" data-id="${d.id}">${esc(d.name)}</button>`)
    .join('');
  return `
    <nav class="tabs no-print">${tabs}<button class="tab add" data-act="add-director">+ Director</button></nav>
    <div class="layout">
      <aside class="card side no-print">
        <label>Director name<input data-act="rename" value="${esc(director.name)}"></label>
        ${state.directors.length > 1 ? `<button class="link danger" data-act="remove-director">Remove this director</button>` : ''}
        <hr>
        ${form()}
      </aside>
      <main class="results">
        ${error ? `<div class="card err">${esc(error)}</div>` : results(result, txns, actual)}
      </main>
    </div>`;
}

function form() {
  const t = TYPES[draft.type];
  const credit = t.sign === -1;
  const typeOpts = Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${draft.type === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('');
  const stratOpts = [['default', 'Use default'], ['smart', 'Deadline-aware'], ['expensive', 'Highest rate first'], ['fifo', 'Oldest first']]
    .map(([k, v]) => `<option value="${k}" ${draft.strategy === k ? 'selected' : ''}>${v}</option>`).join('');
  return `
    <form id="txn-form" autocomplete="off">
      <h2>${confirming ? 'Confirm planned entry' : editingId ? 'Edit transaction' : 'Add transaction'}</h2>
      ${confirming ? '<p class="hint confirm-hint">Check the date and amount are what actually happened, then save. It will no longer be planned.</p>' : ''}
      <label>Type<select name="type">${typeOpts}</select></label>
      <div class="grid2">
        ${dateField({ label: 'Date', attrs: 'name="date" required', value: draft.date })}
        <label>Amount (£)<input name="amount" inputmode="decimal" value="${esc(draft.amount)}" placeholder="0.00" required></label>
      </div>
      ${t.bnb ? `<label class="check"><input type="checkbox" name="arrangements" ${draft.arrangements ? 'checked' : ''}> Arrangements to redraw existed when repaid
        <small>Applies the s464C(3) arrangements rule if £15,000+ was outstanding.</small></label>` : ''}
      ${credit ? `<label>Allocate to loans<select name="strategy">${stratOpts}</select></label>` : ''}
      ${draft.type === 'interest_paid' ? forYearField() : ''}
      <label class="check"><input type="checkbox" name="planned" ${draft.planned ? 'checked' : ''}> Planned (not yet happened)</label>
      <label>Note<input name="note" value="${esc(draft.note)}" placeholder="Optional"></label>
      <p class="hint">${hintFor(draft.type)}</p>
      <div class="row">
        <button type="submit" class="primary">${confirming ? 'Confirm as actual' : editingId ? 'Save' : 'Add'}</button>
        ${editingId ? '<button type="button" data-act="cancel-edit">Cancel</button>' : ''}
      </div>
    </form>`;
}

// Interest counts for the tax year it is paid for, which can be earlier than the year it is paid in.
function forYearField() {
  const now = taxYearOf(toDay(todayIso()));
  const years = Array.from({ length: 7 }, (_, i) => now + 1 - i);
  const opts = years.map((y) => `<option value="${y}" ${String(draft.forYear) === String(y) ? 'selected' : ''}>${taxYearLabel(y)}</option>`).join('');
  return `<label>For tax year<select name="forYear"><option value="">The tax year it was paid in</option>${opts}</select>
    <small>Interest paid after 5 April can count for the earlier year if it is for that year and the loan terms required it then.</small></label>`;
}

function hintFor(type) {
  return {
    advance: 'Money taken by the director, or personal costs paid by the company.',
    repayment: 'Cash repaid by the director. Subject to the bed and breakfasting rules.',
    expenses: 'Company costs the director paid personally, home office rent, trivial benefits or other amounts credited to the account.',
    brought_forward: 'Credit balance carried in from before your first entry.',
    dividend: 'Dividend credited to the account. Use the date it was paid or credited. Outside the bed and breakfasting rules.',
    dividend_direct: 'Dividend paid straight to the director, not through the loan account. No effect on the balance, s455 or benefit in kind; counted in the dividend tax figures.',
    salary: 'Net salary or bonus credited to the account after PAYE. Outside the bed and breakfasting rules.',
    writeoff: 'Loan formally released. Taxed on the director as dividend income; s458 relief for the company.',
    interest_paid: 'Interest actually paid to the company under the loan terms. Reduces the benefit in kind for the tax year it is paid for; no effect on the balance. Interest added to the loan does not count.',
  }[type];
}

function results(r, txns, actual) {
  if (!txns.length) {
    return `<div class="card"><p class="empty">No transactions yet for this director.</p></div>${rates()}`;
  }
  return [summary(r, actual), warnings(r), periodsTable(r), reliefTable(r), bikTable(r), dividendsByYear(r), ledger(r, txns.filter((t) => t.planned).length), rates()].join('');
}

// With planned entries, show the actual position and the position once the plans happen side by
// side, so every card in a row is on the same basis.
function summary(r, actual) {
  if (!actual) return actualCards(r) + split(deadlines(r, 'Deadlines'), dividendTax(r));
  return `<h2 class="cards-title">Actual entries</h2>${actualCards(actual)}
    <h2 class="cards-title">With planned entries</h2>${plannedCards(r, actual)}
    ${split(deadlines(r, 'Deadlines with planned entries'), dividendTax(r))}`;
}

// Side by side when both are present; either one alone takes the full width.
function split(...parts) {
  const html = parts.filter(Boolean);
  return html.length ? `<div class="split">${html.join('')}</div>` : '';
}

// Dividend tax for the current and later tax years, at each rate: the director's other income
// decides which applies, and the calculator does not know it.
function dividendTax(r) {
  const current = taxYearOf(r.asAt);
  const planned = new Map();
  for (const t of r.ledger) {
    if (t.planned && (t.type === 'dividend' || t.type === 'dividend_direct' || t.type === 'writeoff')) {
      const y = taxYearOf(t.day);
      planned.set(y, (planned.get(y) || 0) + t.amount);
    }
  }
  const years = r.bik.filter((y) => y.year >= current && (y.dividends || y.directDividends || y.writeoffs));
  if (!years.length) return '';
  const blocks = years.map((y) => {
    const e = dividendTaxEstimate(y.dividends + y.directDividends + y.writeoffs, y.year);
    const p = planned.get(y.year) || 0;
    const what = [
      y.dividends ? `${money(y.dividends)} dividends credited to the loan account` : '',
      y.directDividends ? `${money(y.directDividends)} paid direct` : '',
      y.writeoffs ? `${money(y.writeoffs)} written off (taxed as a dividend)` : '',
    ].filter(Boolean).join(' and ');
    return `<div class="divtax">
      <h3>${taxYearLabel(y.year)}${y.year === current ? ' (this tax year)' : ''}</h3>
      <p class="hint">${what}${p ? (p === e.amount ? ', all planned' : `, including ${money(p)} planned`) : ''}. Less the ${pounds(e.allowance)} dividend allowance.</p>
      <table><tbody>${e.bands.map((b) => `<tr><td>${b.label}</td><td class="n">${formatBp(b.bp)}</td><td class="n"><b>${money(b.tax)}</b></td></tr>`).join('')}</tbody></table>
    </div>`;
  }).join('');
  const t = dividendTaxEstimate(0, current).thresholds;
  return `<section class="card"><h2>Personal tax on these dividends</h2>${blocks}
    <p class="hint">Which rate applies depends on the director's total income for the year, including salary and other income, which this calculator does not know. Basic rate applies up to ${pounds(t.higherFrom)} of total income, higher rate up to ${pounds(t.additionalFrom)}, and additional rate above that. Only dividends recorded here are counted, whether credited to the loan account or paid direct, and the allowance is assumed not to be used elsewhere.</p>
    <p class="hint warn-note">Between ${pounds(t.taperFrom)} and ${pounds(t.additionalFrom)} of income, the ${pounds(t.personalAllowance)} personal allowance is withdrawn at £1 for every £2 over ${pounds(t.taperFrom)}, so dividends in that range are taxed at over 50% in effect.</p>
  </section>`;
}

const totalS455 = (r) => r.periods.reduce((a, p) => a + p.tax, 0);

function change(now, base, { lessIsGood = true } = {}) {
  const d = now - base;
  if (!d) return 'no change';
  const good = (d < 0) === lessIsGood;
  return `<span class="${good ? 'ok' : 'bad'}">${money(Math.abs(d))} ${d < 0 ? 'less' : 'more'}</span> than actual`;
}

function plannedCards(r, actual) {
  const last = r.ledger.at(-1);
  const endDay = Math.max(r.asAt, last ? last.day : r.asAt);
  const bal = last && last.day > r.asAt ? last.balance : r.summary.balance;
  const next = r.summary.actions[0];
  const nextActual = actual.summary.actions[0];
  let nextNote = 'nothing at risk on these figures';
  if (next) {
    nextNote = `repay by ${day(next.lastDay)} to avoid ${money(next.tax)}`;
  } else if (nextActual) {
    nextNote = 'planned entries clear every pending charge';
  }
  return `
    <section class="cards planned-cards">
      <div class="card stat"><span>Balance at ${day(endDay)}</span><strong>${money(Math.abs(bal))}</strong><small>${bal >= 0 ? 'owed by director' : 'owed to director'}, ${change(bal, actual.summary.balance)}</small></div>
      <div class="card stat ${next ? 'alert' : ''}"><span>Next s455 deadline</span>
        ${next ? `<strong>${money(next.amount)}</strong>` : '<strong>None</strong>'}<small>${nextNote}</small>
      </div>
      <div class="card stat"><span>s455 in total, all periods</span><strong>${money(totalS455(r))}</strong><small>${change(totalS455(r), totalS455(actual))} (${money(totalS455(actual))})</small></div>
      <div class="card stat"><span>s458 relief to come</span><strong>${money(r.summary.reliefPending)}</strong><small>${change(r.summary.reliefPending, actual.summary.reliefPending, { lessIsGood: false })}</small></div>
    </section>`;
}

// Each deadline with the personal tax cost of clearing it by a dividend instead, at each rate.
// The dividend is taken to fall in the tax year of the last day, and on top of the allowance.
function deadlines(r, title) {
  const s = r.summary;
  if (!s.actions.length) return '';
  const items = s.actions.map((a) => {
    const e = dividendTaxEstimate(a.amount, taxYearOf(a.lastDay), { useAllowance: false });
    const [basic, higher, additional] = e.bands.map((b) => money(b.tax));
    const c = loanCarryingCost(a.amount, a.lastDay);
    const it = c.incomeTax.map(money).join(' / ');
    return `<li>Repay <b>${money(a.amount)}</b> by <b>${day(a.lastDay)}</b> to avoid ${money(a.tax)} s455
      <br><small><b>Clear it with a dividend:</b> ${basic} / ${higher} / ${additional} dividend tax, once.</small>
      <br><small><b>Leave it outstanding:</b> ${money(a.tax)} s455, repaid once cleared, plus each year a ${money(c.benefit)} benefit in kind at ${formatBp(c.oriBp)}: ${it} income tax and ${money(c.class1A)} Class 1A for the company, not repaid.</small></li>`;
  }).join('');
  return `<section class="card"><h2>${title}</h2><ul class="plain deadlines">${items}</ul>
    <p class="hint">Rates shown as basic / higher / additional. s455 is repaid as s458 relief once the loan is cleared, 9 months and 1 day after the end of the accounting period it is cleared in. Dividend tax, tax on the benefit in kind and Class 1A are not. The benefit in kind arises only while the account is over £10,000, and not if the director pays interest at the official rate (the company is then taxed on that interest). A loan cleared later with a dividend still pays the dividend tax then. Dividend tax shown assumes the allowance is already used; income tax rates are for England, Wales and Northern Ireland.</p></section>`;
}

function actualCards(r) {
  const s = r.summary;
  const next = s.actions[0];
  const balLabel = s.balance >= 0 ? 'owed by director' : 'owed to director';
  return `
    <section class="cards">
      <div class="card stat"><span>Balance at ${day(r.asAt)}</span><strong>${money(Math.abs(s.balance))}</strong><small>${balLabel}</small></div>
      <div class="card stat ${next ? 'alert' : ''}"><span>Next s455 deadline</span>
        ${next ? `<strong>${money(next.amount)}</strong><small>repay by ${day(next.lastDay)} to avoid ${money(next.tax)}</small>` : '<strong>None</strong><small>nothing at risk on current figures</small>'}
      </div>
      <div class="card stat"><span>s455 due or paid</span><strong>${money(s.s455Charged)}</strong><small>relief claimable now ${money(s.reliefAvailable)}</small></div>
      <div class="card stat"><span>s458 relief to come</span><strong>${money(s.reliefPending)}</strong><small>${s.reliefPending ? 'see relief table' : 'none'}</small></div>
    </section>`;
}

function warnings(r) {
  if (!r.warnings.length) return '';
  const order = { error: 0, warning: 1, info: 2 };
  const items = [...r.warnings].sort((a, b) => order[a.level] - order[b.level]);
  return `<section class="card"><h2>Points to check</h2><ul class="warnings">${items.map((w) => `<li class="${w.level}">${esc(w.msg)}</li>`).join('')}</ul></section>`;
}

function periodsTable(r) {
  const rows = r.periods.filter((p) => p.advanced || p.reliefs.length || (r.asAt >= p.start && r.asAt <= p.end));
  const status = { open: 'Open', window: '9-month window', charged: 'Past due date' };
  const body = rows.map((p) => {
    const projected = p.status !== 'charged' ? ' <em>projected</em>' : '';
    const bands = p.bands.filter((b) => b.chargeable).map((b) => `${formatBp(b.bp)} on ${money(b.chargeable)}`).join('<br>');
    const relief = p.reliefs.reduce((a, x) => a + x.tax, 0);
    return `<tr>
      <td>${day(p.start)} to ${day(p.end)}${p.splitFromLongPeriod ? ' <em>split</em>' : ''}</td>
      <td>${day(p.due)}</td>
      <td><span class="pill ${p.status}">${status[p.status]}</span></td>
      <td class="n">${money(p.advanced)}</td>
      <td class="n">${money(p.atEnd)}</td>
      <td class="n">${money(p.repaidInWindow)}</td>
      <td class="n">${money(p.chargeable)}</td>
      <td class="n"><b>${money(p.tax)}</b>${projected}${bands ? `<br><small>${bands}</small>` : ''}</td>
      <td class="n">${relief ? money(relief) : ''}</td>
    </tr>`;
  }).join('');
  return `<section class="card"><h2>s455 by accounting period</h2>
    <div class="scroll"><table>
      <thead><tr><th>Accounting period</th><th>CT due date</th><th>Status</th><th class="n">Loans made</th><th class="n">Outstanding at period end</th><th class="n">Repaid before due date</th><th class="n">Chargeable</th><th class="n">s455</th><th class="n">s458 relief arising</th></tr></thead>
      <tbody>${body}</tbody></table></div>
      <p class="hint">Loans made in a period are charged on whatever is still outstanding on the CT due date. A repayment matched to a new loan under the bed and breakfasting rules does not reduce the earlier period's loans.</p>
    </section>`;
}

function reliefTable(r) {
  if (!r.reliefs.length) return '';
  const body = r.reliefs.map((x) => `<tr>
    <td>${day(x.loanDay)}</td><td>${day(x.day)}</td><td>${esc(TYPES[x.kind]?.label || 'Matched repayment')}</td>
    <td class="n">${money(x.amount)}</td><td class="n">${formatBp(x.bp)}</td><td class="n"><b>${money(x.tax)}</b></td><td>${day(x.claimableFrom)}</td></tr>`).join('');
  return `<section class="card"><h2>s458 relief</h2>
    <div class="scroll"><table><thead><tr><th>Loan made</th><th>Cleared</th><th>How</th><th class="n">Amount</th><th class="n">Rate</th><th class="n">Relief</th><th>Claimable from</th></tr></thead>
    <tbody>${body}</tbody></table></div>
    <p class="hint">Relief is due 9 months and 1 day after the end of the accounting period in which the loan was cleared. Claim it within 4 years of the end of that period.</p></section>`;
}

function bikTable(r) {
  const years = r.bik.filter((y) => y.max || y.dividends || y.salary || y.writeoffs || y.interestPaid);
  if (!years.length) return '';
  const showWo = years.some((y) => y.writeoffs);
  const showInt = years.some((y) => y.interestPaid || y.beneficial);
  const body = years.map((y) => `<tr>
    <td>${y.label}</td>
    <td class="n">${money(y.max)}</td>
    <td>${benefitStatus(y)}</td>
    <td class="n">${formatBp(Math.round(y.avgOriBp))}</td>
    <td class="n">${y.beneficial ? money(y.average) : ''}${y.beneficial ? `<br><small>${y.months} whole tax months</small>` : ''}</td>
    <td class="n">${y.beneficial ? money(y.precise) : ''}</td>
    ${showInt ? `<td class="n">${y.interestPaid ? money(y.interestPaid) : ''}${y.beneficial && !y.coveredByInterest ? `<br><small>${money(y.average)} needed</small>` : ''}</td>` : ''}
    <td class="n"><b>${y.beneficial ? money(y.cashAverage) : ''}</b></td>
    <td class="n">${y.beneficial ? money(y.class1A) : ''}${y.beneficial ? `<br><small>at ${formatBp(y.class1ABp)}</small>` : ''}</td>
    ${showWo ? `<td class="n">${y.writeoffs ? money(y.writeoffs) : ''}</td>` : ''}
  </tr>`).join('');
  return `<section class="card"><h2>Beneficial loan by tax year</h2>
    <div class="scroll"><table><thead><tr><th>Tax year</th><th class="n">Highest balance</th><th>Benefit?</th><th class="n">Official rate</th><th class="n">Official rate interest: average method</th><th class="n">Official rate interest: precise method</th>${showInt ? '<th class="n">Interest paid</th>' : ''}<th class="n">Cash equivalent (P11D)</th><th class="n">Class 1A</th>${showWo ? '<th class="n">Written off</th>' : ''}</tr></thead>
    <tbody>${body}</tbody></table></div>
    <p class="hint">Cash equivalent is the official rate interest less any interest the director pays for the year. No benefit arises if the interest paid is at least the official rate interest, which happens when the loan carries interest at or above the official rate and the interest is actually paid (interest added to the loan does not count). The interest does not have to be paid by 5 April, or monthly: it counts for the year it is paid for, provided the loan terms required it during that year. Paying within the year is simplest, as HMRC normally works from the interest paid in the year. Record payments as "Interest paid to company"; the company pays corporation tax on that interest. The average method is the default. The director can elect the precise method if lower; HMRC can require it if higher.</p></section>`;
}

function benefitStatus(y) {
  if (!y.beneficial) return 'No';
  if (y.coveredByInterest) return '<span class="pill">Covered by interest</span>';
  return '<span class="pill charged">Over £10,000</span>';
}

// Dividends credited to the loan account, by tax year: the current year and the four before it,
// plus any later year with planned dividends. Collapsed by default.
const DIVIDEND_YEARS_BACK = 4;

function dividendsByYear(r) {
  const current = taxYearOf(r.asAt);
  const byYear = new Map();
  for (const t of r.ledger) {
    if (t.type !== 'dividend' && t.type !== 'dividend_direct') continue;
    const y = taxYearOf(t.day);
    if (!byYear.has(y)) byYear.set(y, []);
    byYear.get(y).push(t);
  }
  const last = Math.max(current, ...byYear.keys());
  const years = [];
  for (let y = last; y >= current - DIVIDEND_YEARS_BACK; y--) years.push(y);
  const all = years.flatMap((y) => byYear.get(y) || []);
  if (!all.length) return '';
  const total = all.reduce((a, t) => a + t.amount, 0);

  const blocks = years.map((y) => {
    const list = byYear.get(y) || [];
    const sum = list.reduce((a, t) => a + t.amount, 0);
    const planned = list.filter((t) => t.planned).reduce((a, t) => a + t.amount, 0);
    const label = `${taxYearLabel(y)}${y === current ? ' (this tax year)' : y > current ? ' (future)' : ''}`;
    if (!list.length) return `<tr class="year"><td colspan="3"><b>${label}</b></td><td class="n">${money(0)}</td></tr>`;
    const e = dividendTaxEstimate(sum, y);
    const rows = list.map((t) => `<tr class="${t.planned ? 'planned' : ''}">
      <td>${day(t.day)}</td>
      <td>${t.planned ? '<span class="pill open">Planned</span> ' : ''}${t.type === 'dividend_direct' ? '<span class="pill window">Paid direct</span> ' : ''}${esc(t.note)}</td>
      <td class="n">${money(t.amount)}</td><td></td></tr>`).join('');
    return `<tr class="year"><td colspan="3"><b>${label}</b> <small>${list.length} ${list.length === 1 ? 'dividend' : 'dividends'}${planned ? `, ${money(planned)} planned` : ''}</small></td><td class="n"><b>${money(sum)}</b></td></tr>
      ${rows}
      <tr class="divtax-row"><td colspan="4"><small>Dividend tax after the ${pounds(e.allowance)} allowance: ${e.bands.map((b) => `${b.label.replace(' rate', '')} ${formatBp(b.bp)} ${money(b.tax)}`).join(' · ')}</small></td></tr>`;
  }).join('');

  return `<details class="card">
    <summary>Dividends by tax year <small>${money(total)} from ${taxYearLabel(years.at(-1))} to ${taxYearLabel(years[0])}</small></summary>
    <div class="scroll"><table class="dividends"><thead><tr><th>Date</th><th>Note</th><th class="n">Amount</th><th class="n">Year total</th></tr></thead>
    <tbody>${blocks}</tbody></table></div>
    <p class="hint">Dividends credited to the loan account, and dividends paid direct where recorded as "Dividend paid direct", by the date paid or credited. Dividends paid direct do not affect the loan account. The tax shown assumes the allowance is not used by other dividends.</p>
  </details>`;
}

function ledger(r, plannedCount = 0) {
  const alloc = new Map(r.allocations.map((a) => [a.txnId, a]));
  const body = r.ledger.map((t) => {
    const a = alloc.get(t.id);
    const sign = TYPES[t.type].sign;
    let detail = '';
    if (a) {
      const parts = a.parts.map((p) => p.bnb
        ? `${money(p.amount)} matched to new loan of ${day(p.loanDay)} (${p.bnb})`
        : `${money(p.amount)} against loan of ${day(p.loanDay)} at ${formatBp(p.bp)}`);
      if (a.offset) parts.push(`${money(a.offset)} set against credit balance`);
      if (a.toCredit) parts.push(`${money(a.toCredit)} to credit balance`);
      detail = parts.join('<br>');
    }
    const flags = [t.planned ? '<span class="pill open">Planned</span>' : '', t.arrangements ? '<span class="pill window">Arrangements</span>' : ''].join(' ');
    return `<tr class="${t.planned ? 'planned' : ''}">
      <td>${day(t.day)}</td>
      <td>${esc(TYPES[t.type].label)}${t.forYear != null ? ` for ${taxYearLabel(t.forYear)}` : ''} ${flags}${t.note ? `<br><small>${esc(t.note)}</small>` : ''}</td>
      <td class="n">${sign === 0 ? money(t.amount) : money(sign * t.amount)}</td>
      <td class="n">${sign === 0 ? '' : money(t.balance)}</td>
      <td><small>${detail}</small></td>
      <td class="no-print nowrap">${t.planned ? `<button class="link" data-act="confirm" data-id="${t.id}">Confirm</button> ` : ''}<button class="link" data-act="edit" data-id="${t.id}">Edit</button> <button class="link danger" data-act="delete" data-id="${t.id}">Delete</button></td>
    </tr>`;
  }).join('');
  const removePlanned = plannedCount
    ? `<button class="link danger no-print" data-act="remove-planned">Remove all planned entries (${plannedCount})</button>`
    : '';
  return `<section class="card"><div class="card-head"><h2>Ledger and allocation</h2>${removePlanned}</div>
    <div class="scroll"><table><thead><tr><th>Date</th><th>Transaction</th><th class="n">Amount</th><th class="n">Balance</th><th>Allocated to</th><th class="no-print"></th></tr></thead>
    <tbody>${body}</tbody></table></div>
    <p class="hint">Positive balance means the director owes the company.</p></section>`;
}

function rates() {
  const list = (rows, unit = 'bp') => rows.map((r) => `<li>From ${r.from === '1900-01-01' ? 'earlier years' : day(toDay(r.from))}: ${formatBp(r[unit])}${r.note ? ` <small>(${esc(r.note)})</small>` : ''}</li>`).join('');
  return `<details class="card no-print"><summary>Rates used</summary>
    <div class="grid3">
      <div><h3>s455 (by loan date)</h3><ul class="plain">${list(S455_RATES)}</ul></div>
      <div><h3>Official rate of interest</h3><ul class="plain">${list(ORI_RATES)}</ul><small>Reviewed quarterly from April 2025. Edit src/engine/rates.js when it changes.</small></div>
      <div><h3>Class 1A NIC</h3><ul class="plain">${list(CLASS_1A_RATES)}</ul></div>
    </div></details>`;
}

// ---------- Events ----------

app.addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset.company) {
    const key = el.dataset.company;
    const c = state.company;
    c[key] = key === 'name' ? el.value : Number(el.value) || '';
    // Most year ends are month ends, so a new month defaults the day to its last day.
    if (key === 'yearEndMonth') c.yearEndDay = c.yearEndMonth ? daysInMonth(2023, c.yearEndMonth) : '';
    return commit();
  }
  if (el.dataset.setting === 'asAt') {
    const v = el.value.trim();
    const iso = parseDateInput(v);
    if (v && !iso) return;
    state.settings.asAt = iso || '';
    return commit();
  }
  if (el.dataset.setting) {
    state.settings[el.dataset.setting] = el.type === 'checkbox' ? el.checked : el.value;
    return commit();
  }
  if (el.dataset.act === 'rename') {
    const d = state.directors.find((x) => x.id === state.activeDirector);
    d.name = el.value.trim() || d.name;
    return commit();
  }
  if (el.form?.id === 'txn-form') {
    readForm(el.form);
    if (el.name === 'type') render();
  }
});

app.addEventListener('input', (e) => {
  if (e.target.dataset.datefield !== undefined) updatePreview(e.target);
  if (e.target.form?.id === 'txn-form') readForm(e.target.form);
});

// Enter in the "as at" box applies it without needing to tab away.
app.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.dataset.setting === 'asAt') e.target.blur();
});

function readForm(f) {
  draft = {
    type: f.type.value,
    date: f.date.value,
    amount: f.amount.value,
    note: f.note.value,
    arrangements: f.arrangements ? f.arrangements.checked : false,
    strategy: f.strategy ? f.strategy.value : 'default',
    planned: f.planned.checked,
    forYear: f.forYear ? f.forYear.value : '',
  };
}

app.addEventListener('submit', (e) => {
  e.preventDefault();
  readForm(e.target);
  const date = parseDateInput(draft.date);
  if (!date) return alertBox('Enter a date, for example 1/5/25 or 1 May 25.');
  let amount;
  try {
    amount = toPence(draft.amount);
  } catch (err) {
    return alertBox(err.message);
  }
  if (amount <= 0) return alertBox('Amount must be more than zero.');
  const t = TYPES[draft.type];
  const record = {
    id: editingId || newId(),
    directorId: state.activeDirector,
    type: draft.type,
    date,
    amount,
    note: draft.note.trim(),
    arrangements: t.bnb ? draft.arrangements : false,
    strategy: t.sign === -1 ? draft.strategy : 'default',
    planned: draft.planned,
    ...(draft.type === 'interest_paid' && draft.forYear !== '' ? { forYear: Number(draft.forYear) } : {}),
  };
  if (editingId) {
    state.transactions = state.transactions.map((x) => (x.id === editingId ? record : x));
  } else {
    state.transactions.push(record);
  }
  editingId = null;
  confirming = false;
  draft = { ...blankDraft(), type: record.type, date: formatDay(toDay(record.date)) };
  commit();
  // Ready for the next entry: date selected so it can be typed over.
  const next = document.querySelector('#txn-form [name=date]');
  next?.focus();
  next?.select();
});

app.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.tagName === 'INPUT') return;
  const act = el.dataset.act;
  if (act === 'bulk') {
    if (!companyReady()) return alertBox('Set the company year end first.');
    const directorId = state.activeDirector;
    openImportDialog({
      company: state.company,
      settings: state.settings,
      existingCount: state.transactions.filter((t) => t.directorId === directorId).length,
      directorName: state.directors.find((d) => d.id === directorId)?.name || 'this director',
      onAdd: (lines, replace) => {
        if (replace) state.transactions = state.transactions.filter((t) => t.directorId !== directorId);
        for (const l of lines) {
          state.transactions.push({
            id: newId(), directorId, type: l.type, date: l.date, amount: l.amount,
            note: l.note || '', arrangements: false, strategy: 'default', planned: false,
          });
        }
        editingId = null;
        confirming = false;
        commit();
      },
    });
  } else if (act === 'restore') {
    openRestoreDialog({
      current: state,
      onRestore: (data) => {
        state = data;
        editingId = null;
        confirming = false;
        draft = blankDraft();
        commit();
      },
    });
  } else if (act === 'example') {
    state = exampleState();
    editingId = null;
    confirming = false;
    draft = blankDraft();
    commit();
  } else if (act === 'export') {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `dla-${(state.company.name || 'company').replace(/\W+/g, '-').toLowerCase()}-${todayIso()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  } else if (act === 'print') {
    window.print();
  } else if (act === 'reset') {
    confirmBox('Clear all data in this browser? Export first if you want to keep it.', () => {
      state = defaultState();
      editingId = null;
      confirming = false;
      draft = blankDraft();
      commit();
    });
  } else if (act === 'remove-planned') {
    const d = state.directors.find((x) => x.id === state.activeDirector);
    const isPlanned = (t) => t.directorId === d.id && t.planned;
    const n = state.transactions.filter(isPlanned).length;
    confirmBox(`Remove ${n} planned ${n === 1 ? 'entry' : 'entries'} for ${d.name}? Actual entries are kept.`, () => {
      if (state.transactions.some((t) => t.id === editingId && isPlanned(t))) {
        editingId = null;
        confirming = false;
        draft = blankDraft();
      }
      state.transactions = state.transactions.filter((t) => !isPlanned(t));
      commit();
    });
  } else if (act === 'director') {
    state.activeDirector = el.dataset.id;
    editingId = null;
    confirming = false;
    commit();
  } else if (act === 'add-director') {
    const id = newId();
    state.directors.push({ id, name: `Director ${state.directors.length + 1}` });
    state.activeDirector = id;
    commit();
  } else if (act === 'remove-director') {
    const d = state.directors.find((x) => x.id === state.activeDirector);
    confirmBox(`Remove ${d.name} and all their transactions?`, () => {
      state.transactions = state.transactions.filter((t) => t.directorId !== d.id);
      state.directors = state.directors.filter((x) => x.id !== d.id);
      state.activeDirector = state.directors[0].id;
      commit();
    });
  } else if (act === 'edit' || act === 'confirm') {
    const t = state.transactions.find((x) => x.id === el.dataset.id);
    editingId = t.id;
    confirming = act === 'confirm';
    draft = { type: t.type, date: formatDay(toDay(t.date)), amount: (t.amount / 100).toFixed(2), note: t.note || '', arrangements: !!t.arrangements, strategy: t.strategy || 'default', planned: confirming ? false : !!t.planned, forYear: t.forYear ?? '' };
    render();
    document.getElementById('txn-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (confirming) {
      const d = document.querySelector('#txn-form [name=date]');
      d?.focus();
      d?.select();
    }
  } else if (act === 'delete') {
    state.transactions = state.transactions.filter((x) => x.id !== el.dataset.id);
    if (editingId === el.dataset.id) {
      editingId = null;
      confirming = false;
    }
    commit();
  } else if (act === 'cancel-edit') {
    editingId = null;
    confirming = false;
    draft = blankDraft();
    render();
  }
});

// In-page dialogs rather than window.alert/confirm, which block automation and look dated.
function alertBox(msg) {
  dialog(`<p>${esc(msg)}</p><div class="row"><button class="primary" data-close>OK</button></div>`);
}

function confirmBox(msg, onYes) {
  const d = dialog(`<p>${esc(msg)}</p><div class="row"><button class="danger" data-yes>Yes</button><button data-close>Cancel</button></div>`);
  d.querySelector('[data-yes]').addEventListener('click', () => {
    d.close();
    d.remove();
    onYes();
  });
}

function dialog(html) {
  const d = document.createElement('dialog');
  d.innerHTML = html;
  document.body.appendChild(d);
  d.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => {
    d.close();
    d.remove();
  }));
  d.showModal();
  return d;
}

render();
