// Bulk import: a Xero Account Transactions export or rows pasted from a spreadsheet.
import { readXlsxRows } from '../import/xlsx.js';
import { parseXeroAccountTransactions } from '../import/xero.js';
import { parsePasted } from '../import/paste.js';
import { planImport, condense, autoCondense, verifyCondensing, defaultStart } from '../import/plan.js';
import { TYPES } from '../engine/engine.js';
import { formatPence } from '../engine/money.js';
import { formatDay, toDay } from '../engine/dates.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const day = (iso) => formatDay(toDay(iso));
const owed = (p) => (p > 0 ? `${formatPence(p)} owed by director` : p < 0 ? `${formatPence(-p)} owed to director` : 'nil');
const MODES = { auto: 'Auto: coarsest that changes nothing', none: 'None: every line', week: 'By week', fortnight: 'By fortnight', month: 'By month' };

export function openImportDialog({ company, settings, existingCount = 0, directorName = '', onAdd }) {
  const ui = { source: 'xero', parsed: null, error: '', start: 'auto', mode: 'auto', replace: true, overrides: {}, paste: '', file: '' };
  const d = document.createElement('dialog');
  d.className = 'wide';
  document.body.appendChild(d);
  const close = () => {
    d.close();
    d.remove();
  };
  d.addEventListener('cancel', (e) => {
    e.preventDefault();
    close();
  });

  function compute() {
    if (!ui.parsed?.entries.length) return null;
    const plan = planImport(ui.parsed, { company, start: ui.start, mode: 'none', overrides: ui.overrides });
    let { mode } = ui;
    let condensed;
    let check;
    if (mode === 'auto') ({ mode, condensed, check } = autoCondense(plan.lines, company, settings));
    else {
      condensed = condense(plan.lines, mode, company);
      check = verifyCondensing(plan.lines, condensed, company, settings);
    }
    return { plan, mode, condensed, check };
  }

  function sourceSection() {
    const radio = (v, label) => `<label class="check"><input type="radio" name="src" value="${v}" ${ui.source === v ? 'checked' : ''}> ${label}</label>`;
    const input = ui.source === 'xero'
      ? `<label class="drop ${ui.file ? 'loaded' : ''}" data-drop>
           <input type="file" accept=".xlsx" data-imp="file" hidden>
           <strong>${ui.file ? esc(ui.file) : 'Drop the Xero export here'}</strong>
           <span>${ui.file ? 'Drop or click to use a different file' : 'or click to choose the .xlsx file'}</span>
         </label>`
      : `<label>Rows<textarea data-imp="paste" rows="6" placeholder="1/5/25&#9;1000&#9;&#9;Car deposit&#10;3/5/25&#9;-250&#10;10/5/25&#9;2400&#9;dividend">${esc(ui.paste)}</textarea></label>
         <p class="hint">One per line: date, amount, type (optional), note (optional). Copy straight from a spreadsheet, or separate with commas. Positive amounts are advances and negative ones repayments unless a type such as dividend, salary or expenses is given.</p>
         <button data-imp="read">Read rows</button>`;
    return `<div class="row src">${radio('xero', 'Xero Account Transactions (.xlsx)')}${radio('paste', 'Paste from a spreadsheet')}</div>${input}`;
  }

  function resultSection(r) {
    const { plan, mode, condensed, check } = r;
    const p = ui.parsed;
    const first = p.entries[0].date;
    const last = p.entries.at(-1).date;
    const closingOk = p.closing == null ? null : p.closing === plan.finalBalance;
    const rec = defaultStart(plan.yearEnds);
    const startOpts = [
      `<option value="all" ${plan.start === 'all' ? 'selected' : ''}>All history</option>`,
      ...plan.yearEnds.map((y) => `<option value="${y.date}" ${plan.start === y.date ? 'selected' : ''}>${day(y.date)}: ${owed(y.balance)}${y.date === rec ? ' (recommended)' : ''}</option>`),
    ].join('');
    const modeOpts = Object.entries(MODES).map(([k, v]) => `<option value="${k}" ${ui.mode === k ? 'selected' : ''}>${v}${k === 'auto' && ui.mode === 'auto' ? ` (${mode})` : ''}</option>`).join('');
    const checkHtml = condensed.length === plan.lines.length
      ? ''
      : check.same
        ? `<p class="ok">Condensing check: s455 and the £10,000 threshold come out the same as with every line.${check.diffs.length ? ' Benefit in kind amounts differ slightly; see below.' : ''}</p>`
        : `<p class="bad">Condensing changes the results. Use a finer grouping or none.</p>`;
    const diffs = check.diffs.length
      ? `<ul class="plain small">${check.diffs.map((x) => `<li>${esc(x.label)}: ${typeof x.full === 'boolean' ? `${x.full ? 'over' : 'under'} with every line, ${x.condensed ? 'over' : 'under'} condensed` : `${formatPence(x.full)} with every line, ${formatPence(x.condensed)} condensed`}</li>`).join('')}</ul>`
      : '';
    const typeOpts = (sel) => Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${sel === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('');
    const rows = plan.lines.map((l) => `<tr>
      <td class="nowrap">${day(l.date)}</td>
      <td>${l.id ? `<select data-imp="type" data-id="${esc(l.id)}">${typeOpts(l.type)}</select>` : esc(TYPES[l.type].label)}</td>
      <td class="n">${formatPence(l.amount)}</td>
      <td><small>${esc(l.note)}</small></td></tr>`).join('');
    const condensedRows = condensed.map((l) => `<tr><td class="nowrap">${day(l.date)}</td><td>${esc(TYPES[l.type].label)}</td><td class="n">${formatPence(l.amount)}</td><td><small>${esc(l.note)}</small></td></tr>`).join('');

    return `
      <p>${p.entries.length} entries from ${day(first)} to ${day(last)}, ending ${owed(plan.finalBalance)}.
        ${closingOk === true ? '<span class="ok">Matches the closing balance in the export.</span>' : ''}
        ${closingOk === false ? `<span class="bad">Does not match the export's closing balance of ${owed(p.closing)}.</span>` : ''}</p>
      <div class="grid2">
        <label>Start from<select data-imp="start">${startOpts}</select>
          <small>A year end when the account was nil or in credit is a clean start: nothing before it can still be charged. Everything earlier becomes one brought-forward line.</small></label>
        <label>Condense<select data-imp="mode">${modeOpts}</select>
          <small>Combines same-type entries. Advances take the earliest date and credits the latest; never across a year end, s455 due date or 5 April.</small></label>
      </div>
      ${checkHtml}${diffs}
      <h3>${plan.lines.length} lines${plan.skipped ? `, ${plan.skipped} earlier entries brought forward` : ''}. Check the types.</h3>
      <div class="table-wrap"><table><thead><tr><th>Date</th><th>Type</th><th class="n">Amount</th><th>From Xero</th></tr></thead><tbody>${rows}</tbody></table></div>
      ${condensed.length !== plan.lines.length ? `<details><summary>Show the ${condensed.length} condensed transactions that will be added</summary>
        <div class="table-wrap"><table><tbody>${condensedRows}</tbody></table></div></details>` : ''}
      <div class="row end">
        ${existingCount ? `<label class="check clear"><input type="checkbox" data-imp="replace" ${ui.replace ? 'checked' : ''}> Clear ${esc(directorName)}'s ${existingCount} existing transaction${existingCount === 1 ? '' : 's'} first</label>` : ''}
        <button data-imp="cancel">Cancel</button><button class="primary" data-imp="add">${ui.replace && existingCount ? 'Clear and add' : 'Add'} ${condensed.length} transactions</button></div>`;
  }

  let last = null;
  function render() {
    let body = '';
    last = null;
    try {
      last = compute();
    } catch (e) {
      ui.error = e.message;
    }
    if (last) body = resultSection(last);
    else body = `<div class="row end"><button data-imp="cancel">Cancel</button></div>`;
    const errs = ui.parsed?.errors?.length ? `<p class="bad">${ui.parsed.errors.map(esc).join('<br>')}</p>` : '';
    const howTo = ui.source === 'xero'
      ? `<p class="hint howto"><b>Getting the export from Xero:</b> Accounting, then Reports, then <b>Account Transactions</b>. Under Accounts select only <b>Directors' Loan Account</b>, set the date range to cover the years you need, click Update, then Export and choose Excel.</p>`
      : '';
    d.innerHTML = `<h2>Bulk import</h2>${sourceSection()}${ui.error ? `<p class="bad">${esc(ui.error)}</p>` : ''}${errs}${body}${howTo}`;
  }

  d.addEventListener('change', async (e) => {
    const el = e.target;
    if (el.name === 'src') {
      ui.source = el.value;
      ui.parsed = null;
      ui.error = '';
      return render();
    }
    const k = el.dataset.imp;
    if (k === 'file' && el.files[0]) return loadFile(el.files[0]);
    if (k === 'start') ui.start = el.value;
    if (k === 'mode') ui.mode = el.value;
    if (k === 'replace') ui.replace = el.checked;
    if (k === 'type') ui.overrides[el.dataset.id] = el.value;
    if (k) render();
  });

  async function loadFile(file) {
    ui.error = '';
    ui.file = file.name;
    try {
      if (!/\.xlsx$/i.test(file.name)) throw new Error('That is not an .xlsx file. Export the report from Xero as Excel.');
      ui.parsed = parseXeroAccountTransactions(await readXlsxRows(await file.arrayBuffer()));
      if (!ui.parsed.entries.length) ui.error = 'No transactions found in that export.';
    } catch (err) {
      ui.parsed = null;
      ui.error = err.message;
    }
    ui.start = 'auto';
    ui.overrides = {};
    render();
  }

  // Drag and drop onto the drop zone.
  const zone = (e) => e.target.closest?.('[data-drop]');
  d.addEventListener('dragover', (e) => {
    if (!zone(e)) return;
    e.preventDefault();
    zone(e).classList.add('over');
  });
  d.addEventListener('dragleave', (e) => zone(e)?.classList.remove('over'));
  d.addEventListener('drop', (e) => {
    if (!zone(e)) return;
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (file) loadFile(file);
  });

  d.addEventListener('input', (e) => {
    if (e.target.dataset.imp === 'paste') ui.paste = e.target.value;
  });

  d.addEventListener('click', (e) => {
    const k = e.target.closest('[data-imp]')?.dataset.imp;
    if (k === 'cancel') return close();
    if (k === 'read') {
      ui.error = '';
      ui.parsed = parsePasted(ui.paste);
      if (!ui.parsed.entries.length && !ui.parsed.errors.length) ui.error = 'No rows found.';
      ui.start = 'all';
      ui.overrides = {};
      return render();
    }
    if (k === 'add' && last) {
      onAdd(last.condensed, ui.replace && existingCount > 0);
      close();
    }
  });

  render();
  d.showModal();
}
