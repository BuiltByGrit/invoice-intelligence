# Security and privacy

## Controls

| Risk | Control |
| --- | --- |
| Visitors reaching private data | The demonstration never calls the API. Every private route requires the owner session. |
| Stolen or forged sessions | Signed 8-hour cookie: HttpOnly, Secure, SameSite=Strict. Writes from other origins are refused. |
| Guessing the access key | At least 24 characters, constant-time comparison, 5 attempts per minute per address |
| AI cost abuse | Owner only, 10 extractions per minute, 50 per day, a daily Neuron budget that cannot exceed Cloudflare's free allowance, approved models only, and no automatic fallback to a paid provider |
| Harmful files | Type detected from contents, 4 MB limit, truncated files refused |
| Unsafe preview | PDFs are drawn to a canvas under a strict content security policy. Downloads are sandboxed attachments. |
| Prompt injection | Documents are passed as untrusted data, the model has no tools, output must match the schema, suspicious text is flagged, and a person decides. |
| SQL injection | Every value is bound |
| Spreadsheet formula injection | Text that could run as a formula is neutralised in CSV |
| Leaking details | Errors shown and logged contain no invoice content, provider response or credential |
| Altered history | Database triggers block changes to audit events while the invoice exists |

## Where data goes

- **Demonstration:** stays in the visitor's browser tab and ends with it.
- **Private workspace:** files and data are stored in your D1 database. By default, extraction also stays on Cloudflare (Workers AI). If you select Anthropic, each document is sent there under its terms.

## Retention and deletion

- The original file is deleted after `DOCUMENT_RETENTION_DAYS` (90 by default) by a daily job. Extracted data and history remain.
- **Delete** removes the invoice, file and history at once. Only its ID, file fingerprint, last status and deletion time remain.
- Cloudflare's D1 recovery feature may keep deleted data for a limited period.
- Confirm your own legal record-keeping duties before deleting real invoices.

## Review on 2026-12-31

The routes, session handling, storage, AI providers, file checks, export, headers and dependencies were reviewed by the development agent. This was not an independent audit or penetration test.

- **Fixed:** with the longest AI timeout, a running extraction could be treated as interrupted and paid for twice. The window is now longer than both attempts.
- **Dependencies:** `npm audit` reported 0 known vulnerabilities.

## Known limitations

- One owner and one key. The audit trail records "owner", not individual people.
- Signing out clears the browser's cookie. To invalidate a copied session, replace the access key.
- Cloudflare applies rate limits per location, so they are approximate.
- There is no malware scan. Workers AI refuses a PDF with more than 40,000 bytes of text; the optional Anthropic provider has no page limit.
- The injection warning is cautious. In the benchmark it also appeared on 2 of 13 harmless invoices.
- Prompt-injection defences reduce risk but cannot guarantee a correct reading. Review remains essential.
- The list shows the latest 500 invoices. The export includes every approved invoice.
- The preview shows the first 10 pages. Download the original for the rest.
