# Architecture

One Cloudflare Worker serves the React application and the private API. The rules are plain TypeScript functions used in both places.

```mermaid
flowchart LR
  V[Visitor] --> D[Demonstration<br/>in the browser]
  D --> R[Shared rules]
  O[Owner] --> W[Private workspace]
  W --> A[Worker API]
  A --> R
  A --> DB[(D1)]
  A --> P[AI provider]
```

| Folder | Responsibility |
| --- | --- |
| `shared/` | Schema, decimal arithmetic, validation, duplicates, workflow, CSV and file checks. No I/O. |
| `worker/` | Routes, owner session, storage and AI providers |
| `src/` | Interface. `workspace.ts` hides whether data lives in the browser or behind the API |
| `migrations/` | D1 schema |
| `samples/` | The 14 synthetic invoices, their true values and expected results |

## Key decisions

**The demonstration runs in the browser.** It needs no database, AI or account, and isolation follows from the design: there is no shared server data to leak.

**AI output is text until parsed.** The provider returns amounts as printed. Deterministic code converts them, and unreadable values are flagged instead of guessed.

**The workflow is a set of pure functions.** Each action takes a record and returns the new record with its audit events, so the demo and the API cannot drift apart.

**Changes and history are written together.** An update succeeds only on the revision the reviewer saw. Its audit events are inserted in the same transaction, only if the update won.

**Documents are stored in D1 in chunks.** This avoids a second storage service. It suits the 4 MB limit and low volume; R2 would be the better choice for large archives.

## States

`uploaded` → `extracting` → `needs_review` → `approved` or `rejected`

A failed extraction becomes `extraction_failed`, where it can be retried or entered by hand. A decision can be reopened with a reason.

## Validation

Tolerances are defined in `shared/validation.ts`. Accepted differences are disclosed in the explanation.

| Comparison | Tolerance |
| --- | --- |
| Quantity × unit price | 1 cent |
| Line totals to subtotal, and tax amounts | 1 cent per line, at most 5 cents |
| Final total | 2 cents, which covers cash rounding |

The checks cover required fields, supporting details, dates, currency, readable amounts, line arithmetic, subtotal, discounts and shipping, tax, final total, and signs of embedded instructions.

GST, HST, PST and QST rates are recognised. An unfamiliar rate raises a question; it is never overwritten. Invoices with no tax are allowed, so no province or treatment is assumed.

## Duplicates

- **Exact:** the file is identical, byte for byte (SHA-256).
- **Potential:** a different file with the same vendor and invoice number; the same vendor, date and total; or the same number, date and total.

Vendor names ignore case, accents, punctuation and legal suffixes. Invoice numbers ignore punctuation, an `INV` prefix and leading zeros.

## AI providers

`worker/providers/` holds one small interface with two implementations: `anthropic` and `workers-ai`. Add another by implementing `ExtractionProvider` and registering it in `index.ts`.
