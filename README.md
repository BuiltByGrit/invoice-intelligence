# Invoice Intelligence

[![CI](https://github.com/BuiltByGrit/invoice-intelligence/actions/workflows/ci.yml/badge.svg)](https://github.com/BuiltByGrit/invoice-intelligence/actions/workflows/ci.yml)

**[Try the live demo](https://invoice.michaelsharan.com/)** (synthetic invoices, no account needed)

Accounts payable automation that reads an invoice with AI, checks the arithmetic with deterministic rules, screens for duplicates and leaves the approval to a person.

![Invoice list with check and duplicate results](docs/images/overview.png)

## What it does

1. **Upload** a PDF, PNG or JPG (up to 4 MB).
2. **Extract** the vendor, dates, line items, taxes and totals with a configurable AI provider. Output must match a strict schema. Anything not printed stays empty.
3. **Validate** with 11 rule-based checks. Each result is Passed, Warning or Failed, with an explanation.
4. **Screen for duplicates**, separating exact copies from potential ones.
5. **Review** beside the original document. Corrections re-run every check.
6. **Approve or reject.** Approving despite a failed check or suspected duplicate requires a written reason.
7. **Export** approved invoices and their line items as CSV.
8. **Audit** every step, including original and corrected values.

The AI never verifies amounts and never approves anything.

![Review screen showing a failed total check](docs/images/review.png)

## Two separate areas

| | Public demonstration (`/`) | Private workspace (`/workspace`) |
| --- | --- | --- |
| Access | Anyone, no account | Owner access key |
| Invoices | 14 synthetic samples | Your uploads |
| Extraction | Prepared reference data, labelled as such | Live: Cloudflare Workers AI by default, Anthropic optional |
| Checks, duplicates, review, export | Same code as the private workspace | Same code |
| Storage | The visitor's own browser tab | Cloudflare D1 |

The demonstration makes no API calls, so visitors cannot reach private invoices or spend AI credit.

## Run it

Requires Node.js 22 or later.

```sh
npm ci
npm run dev          # demonstration at http://localhost:5173
```

For the private workspace:

```sh
cp .dev.vars.example .dev.vars   # then set your own values
npm run build
npx wrangler login               # local AI calls also use your Cloudflare allowance
npm run dev:worker               # http://localhost:8787/workspace
```

## Check it

```sh
npm run lint
npm test                 # unit and integration tests
npm run test:e2e         # browser tests; first run: npx playwright install chromium
npm run benchmark        # rules only; add -- --ai to measure live extraction
```

Current results: [tests](docs/TEST_RESULTS.md) and [benchmark](docs/BENCHMARK_RESULTS.md). On 14 synthetic invoices, Workers AI read all 382 scored fields correctly, using 2.6% of Cloudflare's free daily allowance.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Deployment](docs/DEPLOYMENT.md)
- [Configuration and operating costs](docs/CONFIGURATION.md)
- [Security, retention and limitations](docs/SECURITY.md)
- [Benchmarking, including manual entry](docs/BENCHMARKING.md)
- [Portfolio case study](docs/CASE_STUDY.md)

## Out of scope

Payments, accounting-platform integration, email intake, multiple users and billing. The CSV files have not been tested against QuickBooks or any other import format.
