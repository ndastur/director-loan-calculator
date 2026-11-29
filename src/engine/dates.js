// Dates are whole day numbers (days since 1970-01-01, UTC) to avoid timezone and BST bugs.
const MS = 86400000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function makeDay(y, m, d) {
  return Date.UTC(y, m - 1, d) / MS;
}

export function toDay(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    throw new Error(`Invalid date: ${iso}`);
  }
  const [y, m, d] = iso.split('-').map(Number);
  const day = makeDay(y, m, d);
  if (fromDay(day) !== iso) throw new Error(`Invalid date: ${iso}`);
  return day;
}

export function fromDay(n) {
  return new Date(n * MS).toISOString().slice(0, 10);
}

export function ymd(n) {
  const dt = new Date(n * MS);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}

export function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function isMonthEnd(n) {
  const { y, m, d } = ymd(n);
  return d === daysInMonth(y, m);
}

// Add k calendar months. With monthEnd=true a month-end date maps to the target month-end
// (HMRC practice for "9 months after": 30 June -> 31 March).
export function addMonths(n, k, monthEnd = false) {
  const { y, m, d } = ymd(n);
  const idx = m - 1 + k;
  const ny = y + Math.floor(idx / 12);
  const nm = (((idx % 12) + 12) % 12) + 1;
  const dim = daysInMonth(ny, nm);
  const nd = monthEnd && isMonthEnd(n) ? dim : Math.min(d, dim);
  return makeDay(ny, nm, nd);
}

// Corporation tax (and s455) due date: 9 months and 1 day after the end of the AP.
export function ctDueDate(apEnd) {
  return addMonths(apEnd, 9, true) + 1;
}

// Tax year identified by its starting calendar year (2026 = 6 April 2026 to 5 April 2027).
export function taxYearOf(n) {
  const { y } = ymd(n);
  return n >= makeDay(y, 4, 6) ? y : y - 1;
}

export function taxYearBounds(startYear) {
  return { start: makeDay(startYear, 4, 6), end: makeDay(startYear + 1, 4, 5) };
}

export function taxYearLabel(startYear) {
  return `${startYear}/${String((startYear + 1) % 100).padStart(2, '0')}`;
}

export function formatDay(n) {
  const { y, m, d } = ymd(n);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export function todayIso() {
  const now = new Date();
  return makeDayIso(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

function makeDayIso(y, m, d) {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
