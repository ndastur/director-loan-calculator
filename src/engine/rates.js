// Rate tables keyed by effective-from date. Update here after a Budget or an HMRC rate review.
// The official rate of interest is reviewed quarterly from April 2025, so add a row per change.
import { toDay } from './dates.js';

export const S455_RATES = [
  { from: '1900-01-01', bp: 2500, note: 'Loans made before 6 April 2016' },
  { from: '2016-04-06', bp: 3250, note: 'Loans made 6 April 2016 to 5 April 2022' },
  { from: '2022-04-06', bp: 3375, note: 'Loans made 6 April 2022 to 5 April 2026' },
  {
    from: '2026-04-06',
    bp: 3575,
    note: 'Loans made on or after 6 April 2026 (dividend upper rate rise, Budget 2025)',
    source: 'https://www.icaew.com/insights/tax-news/2026/apr-2026/new-hmrc-tool-for-providing-details-of-directors-loans',
  },
];

// HMRC official rate of interest (beneficial loans). Source: EIM26104 and gov.uk beneficial loan rates.
export const ORI_RATES = [
  { from: '1900-01-01', bp: 400, note: '4% from 6 April 2010; earlier rates not modelled' },
  { from: '2014-04-06', bp: 325 },
  { from: '2015-04-06', bp: 300 },
  { from: '2017-04-06', bp: 250 },
  { from: '2020-04-06', bp: 225 },
  { from: '2021-04-06', bp: 200 },
  { from: '2023-04-06', bp: 225 },
  {
    from: '2025-04-06',
    bp: 375,
    source: 'https://www.gov.uk/hmrc-internal-manuals/employment-income-manual/eim26104',
  },
];

export const CLASS_1A_RATES = [
  { from: '1900-01-01', bp: 1380 },
  { from: '2022-04-06', bp: 1453 },
  { from: '2023-04-06', bp: 1380 },
  { from: '2025-04-06', bp: 1500 },
];

// Beneficial loan de minimis: no charge if total loans never exceed this in the tax year.
export const BIK_THRESHOLD = [
  { from: '1900-01-01', pence: 500000 },
  { from: '2014-04-06', pence: 1000000 },
];

// Dividend tax by tax year (from 6 April). Rates in basis points; allowance in pence.
export const DIVIDEND_TAX = [
  { from: '2016-04-06', basic: 750, higher: 3250, additional: 3810, allowance: 500000 },
  { from: '2018-04-06', basic: 750, higher: 3250, additional: 3810, allowance: 200000 },
  { from: '2022-04-06', basic: 875, higher: 3375, additional: 3935, allowance: 200000 },
  { from: '2023-04-06', basic: 875, higher: 3375, additional: 3935, allowance: 100000 },
  { from: '2024-04-06', basic: 875, higher: 3375, additional: 3935, allowance: 50000 },
  {
    from: '2026-04-06',
    basic: 1075,
    higher: 3575,
    additional: 3935,
    allowance: 50000,
    note: 'Ordinary and upper rates up 2 points (Budget 2025)',
    source: 'https://www.gov.uk/tax-on-dividends/how-dividends-are-taxed',
  },
];

// Income tax rates on earnings (England, Wales and Northern Ireland), for the benefit in kind.
export const INCOME_TAX_RATES = [
  { from: '2010-04-06', basic: 2000, higher: 4000, additional: 5000 },
  { from: '2013-04-06', basic: 2000, higher: 4000, additional: 4500 },
];

// Income tax thresholds (total income), for explanatory notes. Personal allowance is withdrawn
// at £1 for every £2 of adjusted net income over £100,000, so it has gone by £125,140.
export const INCOME_TAX_BANDS = [
  { from: '2021-04-06', personalAllowance: 1257000, higherFrom: 5027000, taperFrom: 10000000, additionalFrom: 12514000 },
];

// Bed and breakfasting thresholds (CTA 2010 s464C).
export const BNB = {
  windowDays: 30,
  minRepayments: 500000, // £5,000
  minNewLoans: 500000, // £5,000
  arrangementsMinOutstanding: 1500000, // £15,000
};

function compile(table) {
  return table.map((r) => ({ ...r, fromDay: toDay(r.from) })).sort((a, b) => a.fromDay - b.fromDay);
}

const compiled = new Map();

export function rateAt(table, day) {
  if (!compiled.has(table)) compiled.set(table, compile(table));
  const rows = compiled.get(table);
  let hit = null;
  for (const r of rows) if (r.fromDay <= day) hit = r;
  if (!hit) throw new Error('No rate for date');
  return hit;
}
