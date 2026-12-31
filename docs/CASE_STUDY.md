# Case study: Invoice Intelligence

## 1. The business problem

Paying an invoice means trusting its numbers. Wrong totals, wrong tax, missing details and repeat submissions are easy to miss when someone is retyping documents, and costly to recover after payment.

## 2. The original manual workflow

This is a typical process, not a study of a specific company:

1. Open the invoice and retype it into a spreadsheet or accounting system.
2. Check the arithmetic and tax by hand, if time allows.
3. Search for an earlier copy.
4. Ask for approval by email.
5. Keep the file somewhere, with little record of who changed what.

## 3. The automated solution

AI does the reading, rules do the checking, and a person decides.

The reviewer sees the original beside the extracted data, with failed checks first and a plain explanation of each. Corrections re-run every check. Approved invoices export as CSV.

## 4. Financial accuracy and governance

- **Separation of duties:** AI output is never used to verify itself.
- **Exact arithmetic:** decimal calculation with documented tolerances of 1 to 5 cents.
- **No silent gaps:** missing and uncertain fields are shown, never filled in.
- **Accountable exceptions:** a failed check or suspected duplicate needs a written reason to approve.
- **Traceability:** original and corrected values are kept in an append-only history.
- **Privacy:** the public demonstration and private invoices share no data.

## 5. Measured outcomes

Measured on 14 synthetic invoices on 2026-12-31:

| Measure | Result |
| --- | --- |
| Validation results matching the expected status | 154 of 154 |
| Duplicate results matching the expected matches | 14 of 14 |
| Average rule processing time per invoice | 1.40 ms |
| Automated checks passing | 152 of 152 ([details](TEST_RESULTS.md)) |
| AI extraction accuracy | Not yet measured |
| Time saved against manual entry | Not yet measured |

The expected results were written alongside the rules, so these figures show that the rules work as designed. They do not predict accuracy on real invoices.

## 6. Potential applications

- Invoice intake for small businesses and bookkeepers
- Pre-payment checks before entry into an accounting system
- Expense, purchase order and delivery note review
- Any process where AI reads a document but a person must stay accountable
