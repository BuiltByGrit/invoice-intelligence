# Configuration

## Secrets

Set these with `npx wrangler secret put NAME`, or in `.dev.vars` for local work. Never put them in `wrangler.jsonc`.

| Name | Required for | Notes |
| --- | --- | --- |
| `OWNER_ACCESS_KEY` | Private workspace | At least 24 characters. Generate with `openssl rand -base64 32`. The workspace stays closed without it. |
| `ANTHROPIC_API_KEY` | Only the optional `anthropic` provider | From the Claude Console. Set a spending limit there. |

## Variables in `wrangler.jsonc`

| Name | Default | Purpose |
| --- | --- | --- |
| `AI_PROVIDER` | `workers-ai` | `workers-ai` or `anthropic`. Any other value turns extraction off; manual entry still works. |
| `AI_MODEL` | `@cf/google/gemma-4-26b-a4b-it` | Workers AI accepts only models on the approved list in `worker/providers/workers-ai.ts`. |
| `AI_TIMEOUT_MS` | `60000` | Per attempt, from 100 to 120000. The `anthropic` provider retries once. |
| `DAILY_EXTRACTION_LIMIT` | `50` | Maximum extractions per UTC day, for either provider |
| `DAILY_NEURON_LIMIT` | `5000` | Maximum Workers AI Neurons per UTC day. Values above 10,000, the free allowance, are treated as 10,000. |
| `DOCUMENT_RETENTION_DAYS` | `90` | Days before the original file is deleted |
| `ANTHROPIC_BASE_URL` | Not set | Optional gateway address |

An unreadable limit blocks extraction instead of removing the limit. Manual entry always works.

### Using Anthropic instead

Set `AI_PROVIDER` to `anthropic` and `AI_MODEL` to `claude-opus-5-6`, then add the `ANTHROPIC_API_KEY` secret. This is a paid service. The Neuron limit does not apply to it; `DAILY_EXTRACTION_LIMIT` does.

## Provider notes

- **workers-ai:** uses the `AI` binding, so there is no key to store. The listed model shows zero data retention on Cloudflare's model page.
- **anthropic:** never tested live here. Its default model requires 30-day data retention by Anthropic. If a request is declined by a safety classifier, the API may retry it on another Claude model.

## Operating costs

| Item | Cost |
| --- | --- |
| Public demonstration | Designed to fit the Cloudflare Workers free plan |
| Private workspace at low volume | Designed to fit the free Workers and D1 allowances; not load tested |
| Workers AI, default model | About 19 Neurons per synthetic invoice. 10,000 per day are free. |
| Claude Opus 5.6, only if selected | US$4 per million input tokens and US$20 per million output tokens (list price, December 2026) |

### What can and cannot cost money

- **Workers Free plan:** Cloudflare stops Workers AI at 10,000 Neurons per day. It cannot bill for more.
- **Workers Paid plan:** usage above 10,000 is billed at US$0.011 per 1,000. This application stops at its own limit, but it cannot see what your **other** projects use. The free allowance is shared across the account, which is why the default is half of it.
- The public demonstration uses no AI.
- The benchmark has its own limit of 5,000 Neurons per run. Its usage is not counted in the application's daily total.

Nothing in this project enables a paid plan. Check your current plan in the Cloudflare dashboard under Workers & Pages.
