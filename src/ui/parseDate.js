// Forgiving UK date entry. Returns ISO yyyy-mm-dd or null.
// Accepts: 1/5/25, 01/05/2025, 1.5.25, 1-5-25, 1 5 25, 010525, 01052025, 1 May 25, 1st May 2025,
// 1 may (current year), 1/5 (current year), 2025-05-01, today.
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function iso(y, m, d) {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

function year(text, now) {
  if (!text) return now.getFullYear();
  const n = Number(text);
  return text.length === 2 ? 2000 + n : n;
}

export function parseDateInput(input, now = new Date()) {
  const s = String(input ?? '').trim().toLowerCase();
  if (!s) return null;
  if (s === 'today' || s === 't') return iso(now.getFullYear(), now.getMonth() + 1, now.getDate());

  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return iso(+m[1], +m[2], +m[3]);

  m = s.match(/^(\d{1,2})[/.\-\s]+(\d{1,2})(?:[/.\-\s]+(\d{2}|\d{4}))?$/);
  if (m) return iso(year(m[3], now), +m[2], +m[1]);

  m = s.match(/^(\d{2})(\d{2})(\d{2}|\d{4})$/);
  if (m) return iso(year(m[3], now), +m[2], +m[1]);

  m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s\-/.,]*([a-z]{3,9})\.?(?:[\s\-/.,]*(\d{2}|\d{4}))?$/);
  if (m) {
    const mi = MONTHS.indexOf(m[2].slice(0, 3));
    if (mi < 0) return null;
    return iso(year(m[3], now), mi + 1, +m[1]);
  }
  return null;
}
