# Configuration

## Secrets

Set these with `npx wrangler secret put NAME`, or in `.dev.vars` for local work. Never put them in `wrangler.jsonc`.

| Name | Required for | Notes |
| --- | --- | --- |
| `OWNER_ACCESS_KEY` | Private workspace | At least 24 characters. Generate with `openssl rand -base64 32`. The workspace stays closed without it. |
| `ANTHROPIC_API_KEY` | `anthropic` provider | From the Claude Console. Set a spending limit there. |

## Variables in `wrangler.jsonc`

| Name | Default | Purpose |
| --- | --- | --- |
| `AI_PROVIDER` | `anthropic` | `anthropic` or `workers-ai`. Any other value turns extraction off; manual entry still works. |
| `AI_MODEL` | `claude-opus-5-6` | Change it together with the provider. Leave empty for the provider's default. |
| `AI_TIMEOUT_MS` | `60000` | Per attempt, from 100 to 120000. The `anthropic` provider retries once. |
| `DAILY_EXTRACTION_LIMIT` | `50` | Maximum extractions per UTC day |
| `DOCUMENT_RETENTION_DAYS` | `90` | Days before the original file is deleted |
| `ANTHROPIC_BASE_URL` | Not set | Optional gateway address |

For `workers-ai`, also add `"ai": { "binding": "AI" }` to `wrangler.jsonc`.

## Provider notes

- **anthropic:** the default model requires 30-day data retention by Anthropic. If a request is declined by a safety classifier, the API may retry it on another Claude model.
- **workers-ai:** tested only with simulated responses, never against the live service. Benchmark it before relying on it.

## Operating costs

| Item | Cost |
| --- | --- |
| Public demonstration | Designed to fit the Cloudflare Workers free plan |
| Private workspace at low volume | Designed to fit the free Workers and D1 allowances; not load tested |
| Claude Opus 5.6 | US$4 per million input tokens and US$20 per million output tokens (list price, December 2026) |
| Workers AI | Free daily allowance, then usage-based on a paid Workers plan |

The cost per invoice has not been measured. `npm run benchmark -- --ai` calls the provider for each sample, so it is billed. The daily limit counts extractions, not pages, so a long PDF costs more.
