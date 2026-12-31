# Résumé wording

Every statement below is supported by the code or an executed test. Add accuracy or time savings only after measuring them with [BENCHMARKING.md](BENCHMARKING.md).

## Project description

**Invoice Intelligence: AI Accounts Payable Automation** | TypeScript, React, Cloudflare Workers, D1, Claude API

Human-in-the-loop application that extracts invoice data with AI, verifies it with deterministic financial rules, screens for duplicates and records every correction and approval in an audit trail.

## Bullets

- Built an end-to-end accounts payable workflow covering invoice upload, AI data extraction, financial validation, duplicate detection, human approval and CSV export.
- Designed 11 deterministic validation checks for line items, discounts, shipping, Canadian sales taxes (GST, HST, PST, QST) and totals, matching all 154 expected results on 14 synthetic test invoices.
- Established AI governance controls, including schema-validated output, prompt-injection safeguards, mandatory human approval, documented exceptions and an append-only audit trail.
- Developed duplicate detection using file hashing and normalized vendor and invoice numbers, correctly classifying all 14 synthetic test invoices.
- Verified the application with 152 automated unit, integration and browser checks, including simulated AI provider failures and timeouts, and desktop and mobile layouts.

## Keywords

AI automation, business process automation, accounts payable, invoice processing, document data extraction, human-in-the-loop, AI governance, workflow automation, data validation, TypeScript, React, REST API, SQL, Cloudflare Workers

## Before an interview

Be ready to say that extraction was tested with simulated AI responses and that live accuracy has not been measured, unless you have since run the AI benchmark.
