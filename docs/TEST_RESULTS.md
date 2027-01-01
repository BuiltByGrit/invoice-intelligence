# Test results

Run on 2027-01-01 (UTC) with Node.js 22.24.0 on Linux.

| Check | Result |
| --- | --- |
| ESLint | Passed |
| TypeScript and production build | Passed |
| Unit tests: money, validation, duplicates, workflow, CSV, files | 112 of 112 passed |
| Integration tests: Worker API with a local D1 database | 52 of 52 passed |
| Browser tests: 4 scenarios, each on desktop and mobile | 8 of 8 passed |
| Live AI benchmark, Workers AI | 14 of 14 extracted, 382 of 382 fields ([all runs](BENCHMARKING.md)) |
| Rules benchmark | 154 of 154 checks, 14 of 14 duplicate results |
| Clean clone: `npm ci` and build | Passed |
| `npm audit` | 0 known vulnerabilities |
| Deployment dry run | Passed |

## What the tests cover

- The full path from upload to CSV export, approval, rejection and reopening
- Correction followed by re-validation, with original and corrected values in the history
- Exact and potential duplicates
- Unsupported, empty, damaged and oversized files
- AI provider errors, invalid output, refusal, timeout and retry
- AI budget: refusal before a call, simultaneous calls, unreadable limits, unapproved models and no paid fallback
- Forged and expired sessions, cross-origin requests and rate limiting
- Retention, deletion and immutable history
- No API calls from the demonstration, and no sideways scrolling on either layout

## Not executed

- **Live AI inside a deployed Worker.** The benchmark ran the same provider code through Cloudflare's REST API. Automated tests use simulated responses.
- **Live Anthropic extraction.**
- **Real invoices.**
- **The private workspace on the deployed site.** Only the demonstration is deployed. See [DEPLOYMENT.md](DEPLOYMENT.md).
- **Import into an accounting system.**
- **Browsers other than Chromium,** and physical phones.
- **Independent security testing.**

Browser tests use Chromium at desktop size and with Pixel 7 emulation.
