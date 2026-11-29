// Browser-only persistence. Nothing leaves the device.
const KEY = 'dla-calculator:v1';

export const newId = () => Math.random().toString(36).slice(2, 10);

export function defaultState() {
  const id = newId();
  return {
    version: 1,
    company: { name: '', yearEndMonth: '', yearEndDay: '' },
    settings: { strategy: 'smart', asAt: '', includePlanned: true },
    directors: [{ id, name: 'Director 1' }],
    activeDirector: id,
    transactions: [],
  };
}

export function exampleState() {
  const d = newId();
  const t = (type, date, pounds, extra = {}) => ({
    id: newId(), directorId: d, type, date, amount: Math.round(pounds * 100),
    note: '', arrangements: false, strategy: 'default', planned: false, ...extra,
  });
  return {
    version: 1,
    company: { name: 'Example Ltd', yearEndMonth: 3, yearEndDay: 31 },
    settings: { strategy: 'smart', asAt: '', includePlanned: true },
    directors: [{ id: d, name: 'Alex' }],
    activeDirector: d,
    transactions: [
      t('advance', '2024-05-01', 8000, { note: 'Car deposit' }),
      t('advance', '2024-09-15', 12000),
      t('repayment', '2025-03-20', 15000, { note: 'Repaid before year end' }),
      t('advance', '2025-04-10', 15000, { note: 'Redrawn three weeks later' }),
      t('dividend', '2025-12-01', 10000, { note: 'Interim dividend credited' }),
      t('interest_paid', '2026-03-31', 200),
      t('advance', '2026-05-01', 20000),
      t('dividend', '2026-12-15', 25000, { planned: true, note: 'Planned interim dividend' }),
    ],
  };
}

export function validate(s) {
  if (!s || typeof s !== 'object') throw new Error('Not a calculator file');
  if (!s.company || !Array.isArray(s.directors) || !Array.isArray(s.transactions)) {
    throw new Error('File is missing company, directors or transactions');
  }
  if (!s.directors.length) throw new Error('File has no directors');
  for (const t of s.transactions) {
    if (!t.id || !t.directorId || !t.type || !t.date || !Number.isInteger(t.amount)) {
      throw new Error('File contains an invalid transaction');
    }
  }
  // Earlier versions stored a start date and first accounts end date; keep the year end from it.
  const company = { ...s.company };
  if (!company.yearEndMonth && /^\d{4}-\d{2}-\d{2}$/.test(company.firstAccountsEnd || '')) {
    company.yearEndMonth = Number(company.firstAccountsEnd.slice(5, 7));
    company.yearEndDay = Number(company.firstAccountsEnd.slice(8, 10));
  }
  delete company.startDate;
  delete company.firstAccountsEnd;
  return {
    ...defaultState(),
    ...s,
    company,
    settings: { ...defaultState().settings, ...s.settings },
    activeDirector: s.directors.some((d) => d.id === s.activeDirector) ? s.activeDirector : s.directors[0].id,
  };
}

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? validate(JSON.parse(raw)) : defaultState();
  } catch {
    return defaultState();
  }
}

export function save(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Storage can be unavailable (private mode); the app still works for the session.
  }
}
