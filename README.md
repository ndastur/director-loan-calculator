# Director's loan account calculator

> [!WARNING]
> **This is not financial, tax, accounting or legal advice.** It is a personal project, provided as is, with no warranty of any kind.
>
> The calculations may be incomplete, out of date or wrong. Tax rates and rules change, and this tool covers only part of the legislation (see "Not modelled" below). **Do not rely on it for actual financial decisions.** Any figures it produces must be checked by a qualified accountant or tax adviser before you act on them, file a return, declare a dividend or repay a loan.

Static web app for UK close companies. Calculates s455 tax by accounting period, s458 relief and reclaim dates, applies the bed and breakfasting rules, and works out the beneficial loan benefit in kind and Class 1A NIC by tax year. Runs entirely in the browser; data stays in localStorage (export and import as JSON).

## Run

```
npm install
npm run dev      # local dev server
npm test         # engine tests (node:test, no dependencies)
npm run build    # static site in dist/
```

## Deploy to Netlify

`netlify.toml` runs the tests and then the build, publishes `dist/`, and sets a strict CSP. Connect the repo, or run `npx netlify deploy --prod --dir=dist` after a build.

## Structure

```
src/engine/   pure calculation code, no DOM
  dates.js    whole-day dates, CT due date, tax years
  periods.js  12-month accounting periods from the year end day and month
  rates.js    s455, official rate, Class 1A, dividend tax, thresholds (edit here after a Budget)
  divtax.js   dividend tax estimate at each rate
  engine.js   lots, B&B matching, allocation, s455/s458
  bik.js      beneficial loan, average and precise methods
src/import/   bulk import: .xlsx reader (no dependencies), Xero Account Transactions parser,
              pasted rows, and the import plan (opening balance, classify, condense, verify)
src/ui/       vanilla JS UI, forgiving date entry (parseDate.js), localStorage
test/         golden tests, including HMRC's CTM61630 and CTM61640 worked examples
```

## Bulk import

In Xero run Accounting > Reports > Account Transactions for the Directors' Loan Account only and export to Excel, then use Bulk import. Alternatively paste rows from any spreadsheet (date, amount, type, note).

- Lines are typed from Xero's source and description (debits are advances; dividend, salary, Receive Money and other credits are told apart). Every type can be changed in the preview.
- The suggested start is the latest year end at which the account was nil or in credit; everything before it becomes one brought-forward line.
- Condensing combines same-type entries by week, fortnight or month. Advances take the earliest date and credits the latest, and groups never cross a year end, an s455 due date or 5 April. The preview recalculates with and without condensing and shows any difference; Auto picks the coarsest grouping that changes nothing.
- The import is checked against the export's closing balance.

## How it calculates

- The only company input is the year end day and month. Accounting periods are the 12 months to that date, generated from the earliest transaction to the as-at date. If the account was not nil at the first entry, enter the brought-forward balance as an advance on the date it arose.
- Each advance is a lot carrying the s455 rate for its date (35.75% from 6 April 2026, 33.75% before) and the accounting period it was made in.
- s455 for a period is charged on that period's lots still outstanding on the CT due date (9 months and 1 day after the period end).
- Credits are allocated to lots. The default is deadline-aware: lots whose s455 deadline is still pending come first (soonest first), then the highest rate, then the oldest. Highest-rate-first and FIFO are available, globally or per repayment.
- 30-day rule: repayments of £5,000 or more that have £5,000 or more of new loans from a later period within 30 days are matched to those new loans rather than relieving the earlier loan. Dividends and salary credited are outside the rule.
- Arrangements rule: applied only when a repayment is flagged, because it depends on intent. The app warns when the pattern suggests it.
- s458 relief is due 9 months and 1 day after the end of the period in which the loan is cleared.
- Benefit in kind applies when the balance exceeds £10,000 at any point in the tax year. Both the average and precise methods are shown, less any interest paid. If the interest paid for the year is at least the official rate interest, there is no benefit and the year is marked "Covered by interest".

## Not modelled

Loans to associates, trusts or LLP members; the s456 exemption; credit balance interest and CT61; changes of accounting reference date, short or long periods; HMRC's published average official rate when the rate changes mid-year (a day-weighted average is used instead).
