# Benchmarking

## Rules

```sh
npm run benchmark
```

Runs the real validation and duplicate code on the 14 synthetic invoices and rewrites [BENCHMARK_RESULTS.md](BENCHMARK_RESULTS.md).

## AI extraction

This calls the paid provider once per sample.

```sh
export ANTHROPIC_API_KEY=...        # in your own terminal only
npm run benchmark -- --ai
```

It measures field accuracy against the known values, extraction time and the number of fields needing correction. Add `--record` to save the output so that the demonstration replays real AI results; then rebuild and run the tests.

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
