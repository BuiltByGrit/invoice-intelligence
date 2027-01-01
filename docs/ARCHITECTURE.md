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

`worker/providers/` holds one small interface with two implementations. `AI_PROVIDER` selects one; neither falls back to the other.

- **`workers-ai` (default):** Gemma 4 26B. A PDF is converted to text by Cloudflare's free converter. PNG and JPG files go to the model's vision input. A PDF that is only a scan has no text, so the owner is asked to upload it as an image.
- **`anthropic` (optional):** sends PDFs and images directly to Claude.

Both must return JSON matching the same schema, which is checked again in code.

### Why Gemma 4 26B

Checked against Cloudflare's model catalogue, pricing and model pages on 2026-12-31:

| Model | Vision | Free plan | JSON schema output | Neurons per million tokens, in / out |
| --- | --- | --- | --- | --- |
| **Gemma 4 26B** | Yes | No paid notice | Documented, and confirmed live | 9,091 / 27,273 |
| Qwen 3.8 27B | Yes | No paid notice | Listed, not tested | 40,909 / 290,909 |
| Llama 4 Scout | Yes | No paid notice | Listed, not tested | 24,545 / 77,273 |
| Llama 3.2 11B Vision | Yes | Licence step first | Not documented | 4,410 / 61,493 |
| Moondream 3.1 | Yes | No paid notice | Not documented | 27,273 / 90,909 |
| DeepSeek V4.1 Flash, Inkling 2 Small | Yes | **Paid access required** | Listed, not tested | Not considered |

Only Gemma was benchmarked. The comparison covers availability, format and price, not accuracy.

### Usage limits

Each call first reserves the most it could use (619 Neurons) in the same database statement that checks the daily budget. Simultaneous calls therefore cannot pass it together. Afterwards the reservation is replaced by the usage Cloudflare reports. If that is unknown, for example after a timeout, the full reservation stands.
