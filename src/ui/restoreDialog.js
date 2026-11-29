// Restore a backup (.json) via a drop zone, with a summary before it replaces anything.
import { validate } from './state.js';
import { formatDay, toDay } from '../engine/dates.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function openRestoreDialog({ current, onRestore }) {
  const ui = { file: '', data: null, error: '' };
  const d = document.createElement('dialog');
  d.className = 'mid';
  document.body.appendChild(d);
  const close = () => {
    d.close();
    d.remove();
  };
  d.addEventListener('cancel', (e) => {
    e.preventDefault();
    close();
  });

  function summary(s) {
    const ye = s.company.yearEndMonth ? `${s.company.yearEndDay} ${MONTHS[s.company.yearEndMonth - 1]}` : 'not set';
    const rows = s.directors.map((dir) => {
      const t = s.transactions.filter((x) => x.directorId === dir.id);
      const dates = t.map((x) => x.date).sort();
      return `<li><b>${esc(dir.name)}</b>: ${t.length} transactions${t.length ? `, ${formatDay(toDay(dates[0]))} to ${formatDay(toDay(dates.at(-1)))}` : ''}</li>`;
    });
    return `<p>${s.company.name ? `<b>${esc(s.company.name)}</b>, year end` : 'Year end'} ${ye}</p><ul class="plain">${rows.join('')}</ul>`;
  }

  function render() {
    const existing = current.transactions.length;
    d.innerHTML = `<h2>Restore a backup</h2>
      <label class="drop ${ui.data ? 'loaded' : ''}" data-drop>
        <input type="file" accept=".json,application/json" data-r="file" hidden>
        <strong>${ui.file ? esc(ui.file) : 'Drop a backup file here'}</strong>
        <span>${ui.file ? 'Drop or click to use a different file' : 'or click to choose the .json file made with Backup'}</span>
      </label>
      ${ui.error ? `<p class="bad">${esc(ui.error)}</p>` : ''}
      ${ui.data ? summary(ui.data) : ''}
      ${ui.data && existing ? `<p class="bad">This replaces everything currently in this browser (${existing} transactions). Make a backup first if you want to keep it.</p>` : ''}
      <div class="row end"><button data-r="cancel">Cancel</button>${ui.data ? '<button class="primary" data-r="go">Restore</button>' : ''}</div>`;
  }

  async function load(file) {
    ui.file = file.name;
    ui.error = '';
    ui.data = null;
    try {
      ui.data = validate(JSON.parse(await file.text()));
    } catch (err) {
      ui.error = `Can't restore that file: ${err instanceof SyntaxError ? 'it is not a backup made by this calculator' : err.message}.`;
    }
    render();
  }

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
    if (e.dataTransfer.files[0]) load(e.dataTransfer.files[0]);
  });
  d.addEventListener('change', (e) => {
    if (e.target.dataset.r === 'file' && e.target.files[0]) load(e.target.files[0]);
  });
  d.addEventListener('click', (e) => {
    const k = e.target.closest('[data-r]')?.dataset.r;
    if (k === 'cancel') close();
    if (k === 'go' && ui.data) {
      onRestore(ui.data);
      close();
    }
  });

  render();
  d.showModal();
}
