# Test results

Run on 2026-12-31 with Node.js 22.24.0 on Linux.

| Check | Result |
| --- | --- |
| ESLint | Passed |
| TypeScript and production build | Passed |
| Unit tests: money, validation, duplicates, workflow, CSV, files | 108 of 108 passed |
| Integration tests: Worker API with a local D1 database | 36 of 36 passed |
| Browser tests: 4 scenarios, each on desktop and mobile | 8 of 8 passed |
| Rules benchmark | 154 of 154 checks, 14 of 14 duplicate results |
| Clean clone: `npm ci`, lint, build, unit and integration tests | Passed |
| `npm audit` | 0 known vulnerabilities |
| Deployment dry run | Passed |

## What the tests cover

- The full path from upload to CSV export, approval, rejection and reopening
- Correction followed by re-validation, with original and corrected values in the history
- Exact and potential duplicates
- Unsupported, empty, damaged and oversized files
- AI provider errors, invalid output, refusal, timeout and retry
- Forged and expired sessions, cross-origin requests and rate limiting
- Retention, deletion and immutable history
- No API calls from the demonstration, and no sideways scrolling on either layout

## Not executed

- **Live AI extraction.** AI responses were simulated, so real accuracy, speed and cost are unknown.
- **The deployed site.** Deployment was attempted but did not complete. See [DEPLOYMENT.md](DEPLOYMENT.md).
- **Import into an accounting system.**
- **Browsers other than Chromium,** and physical phones.
- **Independent security testing.**

Browser tests use Chromium at desktop size and with Pixel 7 emulation.
