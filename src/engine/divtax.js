// Personal tax on dividends credited to the loan account, at each dividend rate. The director's
// other income is not known, so the band that applies cannot be worked out here.
import { taxYearBounds } from './dates.js';
import { DIVIDEND_TAX, INCOME_TAX_BANDS, INCOME_TAX_RATES, ORI_RATES, CLASS_1A_RATES, rateAt } from './rates.js';
import { applyBp } from './money.js';

// useAllowance false gives the marginal cost of an extra dividend on top of others already paid.
export function dividendTaxEstimate(pence, taxYear, { useAllowance = true } = {}) {
  const { start } = taxYearBounds(taxYear);
  const r = rateAt(DIVIDEND_TAX, start);
  const allowance = useAllowance ? Math.min(pence, r.allowance) : 0;
  const taxable = pence - allowance;
  return {
    amount: pence,
    allowance: r.allowance,
    taxable,
    bands: [
      { key: 'basic', label: 'Basic rate', bp: r.basic, tax: applyBp(taxable, r.basic) },
      { key: 'higher', label: 'Higher rate', bp: r.higher, tax: applyBp(taxable, r.higher) },
      { key: 'additional', label: 'Additional rate', bp: r.additional, tax: applyBp(taxable, r.additional) },
    ],
    thresholds: rateAt(INCOME_TAX_BANDS, start),
  };
}

// Yearly cost of leaving an amount outstanding while the account is over the £10,000 threshold:
// the benefit (official rate interest), income tax on it at each rate, and the company's Class 1A.
// None of it is reclaimable, unlike s455.
export function loanCarryingCost(pence, day) {
  const ori = rateAt(ORI_RATES, day).bp;
  const benefit = applyBp(pence, ori);
  const it = rateAt(INCOME_TAX_RATES, day);
  const c1a = rateAt(CLASS_1A_RATES, day).bp;
  return {
    oriBp: ori,
    benefit,
    incomeTax: [it.basic, it.higher, it.additional].map((bp) => applyBp(benefit, bp)),
    class1ABp: c1a,
    class1A: applyBp(benefit, c1a),
  };
}
