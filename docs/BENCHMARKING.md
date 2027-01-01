# Benchmarking

## Rules

```sh
npm run benchmark
```

Runs the real validation and duplicate code on the 14 synthetic invoices and rewrites [BENCHMARK_RESULTS.md](BENCHMARK_RESULTS.md).

## AI extraction

Runs the application's own provider code against the live service, once per sample. Create a Cloudflare API token with **Workers AI: Read and Edit**, then in your own terminal:

```sh
export CLOUDFLARE_ACCOUNT_ID=...
export CLOUDFLARE_API_TOKEN=...
npm run benchmark -- --ai
```

The run stops before it could pass 5,000 Neurons. Change this with `--max-neurons N`, up to the free 10,000. A full run uses about 264.

To measure Anthropic instead, set `AI_PROVIDER=anthropic` and `ANTHROPIC_API_KEY`. That run is paid.

Add `--record` to save the output so that the demonstration replays real AI results; then rebuild and run the tests.

### Scoring

382 values are compared: 332 printed on the invoices, and 50 that are absent and must stay empty. Differences in case, spacing and punctuation are ignored in text. Amounts must match exactly.

### Runs on 2027-01-01 (UTC), Workers AI with Gemma 4 26B

| Run | Fields correct | Validation results | Injection flag | Average time | Slowest | Neurons |
| --- | --- | --- | --- | --- | --- | --- |
| 1, before changes | 381/382 | 143/154 | 5/14 | 7.6 s | 28.5 s | 253.5 |
| 2 | 382/382 | 152/154 | 12/14 | 4.2 s | 9.1 s | 264.0 |
| 3 | 382/382 | 152/154 | 12/14 | 5.0 s | 23.0 s | 263.4 |
| 4 | 382/382 | 152/154 | 12/14 | 3.5 s | 6.1 s | 263.4 |

Run 1 led to three changes: tax rates with a decimal comma (`9,975 %`) are now parsed correctly, and the prompt now defines currency mentions and embedded instructions more precisely. Because those changes were made after seeing these samples, **run 1 is the fairer guide to new invoices**. Accuracy on real invoices is still unmeasured.

## Manual entry

Measure this yourself. The project contains no manual timings.

1. Copy `benchmark/manual-template.csv` to `benchmark/my-timings.csv`.
2. Open a blank spreadsheet with the columns of the invoices export.
3. For each sample, start a timer when you open the invoice. Type in every field and line item, check the totals, then stop. Record `manual_seconds`.
4. Compare your entries with `samples/definitions.ts` and record `manual_errors`.
5. On a **different day**, process the same samples in the private workspace with live AI. Time from upload to decision, including corrections. Record `assisted_seconds` and `assisted_errors`.
6. Summarise:

   ```sh
   npm run benchmark:manual -- benchmark/my-timings.csv
   ```

For a fair comparison:

- Do not use the demonstration for step 5. Its values are prepared, not read by AI.
- Measure at least 10 invoices, and alternate which method goes first if you repeat it.
- State the sample size, and that the invoices were synthetic, whenever you quote the result.
