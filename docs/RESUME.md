# Résumé wording

Every statement below is supported by the code or an executed test. Add accuracy or time savings only after measuring them with [BENCHMARKING.md](BENCHMARKING.md).

## Project description

**Invoice Intelligence: AI Accounts Payable Automation** | TypeScript, React, Cloudflare Workers, D1, Workers AI

Human-in-the-loop application that extracts invoice data with AI, verifies it with deterministic financial rules, screens for duplicates and records every correction and approval in an audit trail.

## Bullets

- Built an end-to-end accounts payable workflow covering invoice upload, AI data extraction, financial validation, duplicate detection, human approval and CSV export.
- Designed 11 deterministic validation checks for line items, discounts, shipping, Canadian sales taxes (GST, HST, PST, QST) and totals, matching all 154 expected results on 14 synthetic test invoices.
- Established AI governance controls, including schema-validated output, prompt-injection safeguards, mandatory human approval, documented exceptions and an append-only audit trail.
- Developed duplicate detection using file hashing and normalized vendor and invoice numbers, correctly classifying all 14 synthetic test invoices.
- Verified the application with 172 automated unit, integration and browser checks, including simulated AI provider failures and timeouts, and desktop and mobile layouts.

- Integrated Cloudflare Workers AI for invoice data extraction, reading all 382 scored fields correctly across 14 synthetic invoices at an average of 3.5 to 5.0 seconds each.
- Controlled AI costs with a pre-call usage budget, approved-model list and daily limits, processing the 14-invoice benchmark with 2.6% of the free daily allowance.

## Keywords

AI automation, business process automation, accounts payable, invoice processing, document data extraction, human-in-the-loop, AI governance, workflow automation, data validation, TypeScript, React, REST API, SQL, Cloudflare Workers

## Before an interview

Be ready to say that the invoices were synthetic and cleanly printed, that the first run scored 381 of 382 before fixes, and that accuracy on real invoices has not been measured.
