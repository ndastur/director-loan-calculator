// Corporation tax accounting periods: 12-month periods ending on the company's year end,
// generated to cover the earliest transaction through to the "as at" date.
// Changes of accounting reference date are not modelled.
import { ymd, makeDay, daysInMonth, ctDueDate, fromDay } from './dates.js';

function yearEndIn(year, m, d) {
  return makeDay(year, m, Math.min(d, daysInMonth(year, m)));
}

export function validYearEnd({ yearEndMonth, yearEndDay } = {}) {
  const m = Number(yearEndMonth);
  const d = Number(yearEndDay);
  return Number.isInteger(m) && m >= 1 && m <= 12 && Number.isInteger(d) && d >= 1 && d <= daysInMonth(2024, m);
}

export function buildPeriods(company, firstDay, untilDay) {
  if (!validYearEnd(company)) throw new Error('Set the company year end day and month');
  const m = Number(company.yearEndMonth);
  const d = Number(company.yearEndDay);

  let y = ymd(firstDay).y;
  let end = yearEndIn(y, m, d);
  if (end < firstDay) end = yearEndIn(++y, m, d);
  let start = yearEndIn(y - 1, m, d) + 1;

  const periods = [];
  for (;;) {
    periods.push({ index: periods.length, start, end, due: ctDueDate(end), label: `${fromDay(start)} to ${fromDay(end)}` });
    if (end >= untilDay) break;
    start = end + 1;
    end = yearEndIn(++y, m, d);
  }
  return { periods, warnings: [] };
}

export function periodIndexOf(periods, day) {
  for (const p of periods) if (day >= p.start && day <= p.end) return p.index;
  return -1;
}
