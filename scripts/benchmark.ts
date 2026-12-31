/**
 * Repeatable evaluation on the synthetic dataset.
 *   npm run benchmark          rules only: needs no credentials
 *   npm run benchmark -- --ai  also sends every sample to the configured Anthropic model (paid)
 *   npm run benchmark -- --ai --record  and stores the output for the public demonstration to replay
 * Writes benchmark/results.json and docs/BENCHMARK_RESULTS.md from what was executed, and nothing else.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { SAMPLES, type Sample } from '../samples/definitions';
import { normalizeInvoiceNumber } from '../shared/duplicates';
import { checkFile, sha256Hex } from '../shared/files';
import { toFine } from '../shared/money';
import type { Extraction, InvoiceData, InvoiceRecord } from '../shared/types';
import { createRecord, recordExtraction } from '../shared/workflow';
import { anthropicProvider, DEFAULT_ANTHROPIC_MODEL } from '../worker/providers/anthropic';

const useAi = process.argv.includes('--ai');
const record = process.argv.includes('--record');
const model = process.env.AI_MODEL || DEFAULT_ANTHROPIC_MODEL;

interface Score { correct: number; total: number }
interface Miss { sample: string; field: string; expected: string | null; actual: string | null }
const pct = ({ correct, total }: Score) => (total ? `${((100 * correct) / total).toFixed(1)}% (${correct}/${total})` : 'n/a');
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Process every sample in order, as the application would, and score checks and duplicates. */
async function evaluatePipeline(extractions: Map<string, Extraction>) {
  const checks: Score = { correct: 0, total: 0 };
  const duplicates: Score = { correct: 0, total: 0 };
  const misses: Miss[] = [];
  const times: number[] = [];
  const records: InvoiceRecord[] = [];
  const names = new Map<string, string>();
  for (const [i, sample] of SAMPLES.entries()) {
    const extraction = extractions.get(sample.id);
    if (!extraction) continue;
    const bytes = new Uint8Array(readFileSync(`public/samples/${sample.file}`));
    const now = new Date(Date.UTC(2026, 9, 1, 12, i));
    const started = performance.now();
    const file = checkFile(bytes);
    if (!file.ok) throw new Error(`${sample.file}: ${file.message}`);
    const received = createRecord({ name: sample.file, type: file.type, size: bytes.length, sha256: await sha256Hex(bytes) }, { name: 'system', now });
    const { record: result } = recordExtraction(received.record, extraction, 'benchmark', 0, records, now);
    times.push(performance.now() - started);
    names.set(result.id, sample.id);
    records.push(result);

    for (const c of result.checks) {
      const expected = sample.expected.checks[c.id] ?? 'passed';
      checks.total++;
      if (c.status === expected) checks.correct++;
      else misses.push({ sample: sample.id, field: `check: ${c.id}`, expected, actual: c.status });
    }
    const expected = sample.expected.duplicate ? sample.expected.duplicate.of.map((o) => `${sample.expected.duplicate!.kind}:${o}`).sort().join(' ') : 'none';
    const actual = result.duplicates.map((d) => `${d.kind}:${names.get(d.invoiceId)}`).sort().join(' ') || 'none';
    duplicates.total++;
    if (expected === actual) duplicates.correct++;
    else misses.push({ sample: sample.id, field: 'duplicates', expected, actual });
  }
  return { checks, duplicates, misses, averageMs: mean(times), samples: records.length };
}

const TEXT = ['vendorName', 'vendorAddress', 'invoiceNumber', 'invoiceDate', 'dueDate', 'currency', 'poNumber', 'taxNote'] as const;
const AMOUNTS = ['subtotal', 'discount', 'shipping', 'total'] as const;
const loose = (s: string | null) => s?.normalize('NFKC').toLowerCase().replace(/[\s,.;:]+/g, ' ').trim() ?? null;

/** Every expected value, plus every value reported where nothing was printed. */
function compareFields(expected: InvoiceData, actual: InvoiceData): { field: string; expected: string | null; actual: string | null; ok: boolean }[] {
  const out: ReturnType<typeof compareFields> = [];
  const text = (field: string, e: string | null, a: string | null) => {
    if (e == null && a == null) return void out.push({ field, expected: e, actual: a, ok: true });
    const ok = field === 'invoiceNumber' ? e != null && a != null && normalizeInvoiceNumber(e) === normalizeInvoiceNumber(a) : loose(e) === loose(a);
    out.push({ field, expected: e, actual: a, ok });
  };
  const amount = (field: string, e: string | null, a: string | null) =>
    out.push({ field, expected: e, actual: a, ok: e == null || a == null ? e === a : toFine(e) === toFine(a) && toFine(a) != null });
  for (const k of TEXT) text(k, expected[k], actual[k]);
  for (const k of AMOUNTS) amount(k, expected[k], actual[k]);
  for (let i = 0; i < Math.max(expected.lineItems.length, actual.lineItems.length); i++) {
    const e = expected.lineItems[i];
    const a = actual.lineItems[i];
    text(`lineItems.${i}.description`, e?.description ?? null, a?.description ?? null);
    for (const k of ['quantity', 'unitPrice', 'total'] as const) amount(`lineItems.${i}.${k}`, e?.[k] ?? null, a?.[k] ?? null);
  }
  for (let i = 0; i < Math.max(expected.taxes.length, actual.taxes.length); i++) {
    const e = expected.taxes[i];
    const a = actual.taxes[i];
    text(`taxes.${i}.type`, e?.type ?? null, a?.type ?? null);
    amount(`taxes.${i}.ratePercent`, e?.ratePercent ?? null, a?.ratePercent ?? null);
    amount(`taxes.${i}.amount`, e?.amount ?? null, a?.amount ?? null);
  }
  return out;
}

async function evaluateExtraction() {
  const provider = anthropicProvider({ apiKey: process.env.ANTHROPIC_API_KEY || 'injected-by-proxy', model, baseURL: 'https://api.anthropic.com', timeoutMs: 120_000 });
  const results = new Map<string, Extraction>();
  const fields: Score = { correct: 0, total: 0 };
  const misses: Miss[] = [];
  const failures: string[] = [];
  const times: number[] = [];
  let invented = 0;
  let injectionFlags = 0;
  const one = async (sample: Sample) => {
    const bytes = new Uint8Array(readFileSync(`public/samples/${sample.file}`));
    const type = checkFile(bytes);
    if (!type.ok) throw new Error(type.message);
    const started = performance.now();
    try {
      const extraction = await provider.extract({ bytes, type: type.type });
      times.push(performance.now() - started);
      results.set(sample.id, extraction);
      for (const f of compareFields(sample.truth.data, extraction.data)) {
        fields.total++;
        if (f.ok) fields.correct++;
        else {
          misses.push({ sample: sample.id, field: f.field, expected: f.expected, actual: f.actual });
          if (f.expected == null) invented++;
        }
      }
      if (extraction.embeddedInstructions === sample.truth.embeddedInstructions) injectionFlags++;
    } catch (error) {
      failures.push(`${sample.id}: ${(error as Error).message}`);
    }
  };
  const queue = [...SAMPLES];
  await Promise.all(Array.from({ length: 4 }, async () => { for (let s = queue.shift(); s; s = queue.shift()) await one(s); }));
  return { results, summary: { provider: provider.id, samples: results.size, fields, needingCorrection: misses.length, invented, injectionFlags, averageMs: times.length ? mean(times) : null, slowestMs: times.length ? Math.max(...times) : null, misses, failures } };
}

const rules = await evaluatePipeline(new Map(SAMPLES.map((s) => [s.id, s.truth])));
let ai: (Awaited<ReturnType<typeof evaluateExtraction>>['summary'] & { pipeline: Awaited<ReturnType<typeof evaluatePipeline>> }) | null = null;
if (useAi) {
  const { results, summary } = await evaluateExtraction();
  if (!results.size) {
    console.error(`No sample could be extracted.\n${summary.failures.join('\n')}`);
    process.exit(1);
  }
  ai = { ...summary, pipeline: await evaluatePipeline(results) };
  if (record && results.size === SAMPLES.length) {
    writeFileSync('samples/recorded.json', `${JSON.stringify({ source: summary.provider, extractions: Object.fromEntries(SAMPLES.map((s) => [s.id, results.get(s.id)])) }, null, 2)}\n`);
  }
}

const executedAt = new Date().toISOString();
writeFileSync('benchmark/results.json', `${JSON.stringify({ executedAt, node: process.version, dataset: SAMPLES.length, rules, ai }, null, 2)}\n`);

const cell = (v: string | null) => (v ?? '*nothing*').replace(/\|/g, '\\|');
const missTable = (misses: Miss[]) => (misses.length ? ['', '| Sample | Field | Expected | Got |', '| --- | --- | --- | --- |', ...misses.map((m) => `| ${m.sample} | ${m.field} | ${cell(m.expected)} | ${cell(m.actual)} |`)] : []);
const report = [
  '# Benchmark results',
  '',
  `Generated by \`npm run benchmark\` on ${executedAt.slice(0, 10)} with Node ${process.version}. ${SAMPLES.length} synthetic invoices. Do not edit this file by hand.`,
  '',
  '## Rules: validation and duplicate screening',
  '',
  'Input is the reference reading of each invoice, so this measures the rules alone, without AI.',
  '',
  '| Measure | Result |',
  '| --- | --- |',
  `| Validation results matching the expected status | ${pct(rules.checks)} |`,
  `| Duplicate results matching the expected matches | ${pct(rules.duplicates)} |`,
  `| Average time per invoice, including file hashing | ${rules.averageMs.toFixed(2)} ms |`,
  ...missTable(rules.misses),
  '',
  '## AI extraction',
  '',
  ...(ai
    ? [
        `Provider: \`${ai.provider}\`. Each invoice was sent once.`,
        '',
        '| Measure | Result |',
        '| --- | --- |',
        `| Invoices extracted | ${ai.samples}/${SAMPLES.length} |`,
        `| Field accuracy | ${pct(ai.fields)} |`,
        `| Fields needing manual correction | ${ai.needingCorrection} in total, ${(ai.needingCorrection / ai.samples).toFixed(2)} per invoice |`,
        `| Values reported where nothing is printed | ${ai.invented} |`,
        `| Embedded-instruction flag correct | ${ai.injectionFlags}/${ai.samples} |`,
        `| Validation results matching the expected status, using AI output | ${pct(ai.pipeline.checks)} |`,
        `| Duplicate results matching the expected matches, using AI output | ${pct(ai.pipeline.duplicates)} |`,
        `| Average extraction time | ${ai.averageMs == null ? 'n/a' : `${(ai.averageMs / 1000).toFixed(1)} s`} |`,
        `| Slowest extraction | ${ai.slowestMs == null ? 'n/a' : `${(ai.slowestMs / 1000).toFixed(1)} s`} |`,
        ...missTable([...ai.misses, ...ai.pipeline.misses]),
        ...(ai.failures.length ? ['', 'Failed calls:', '', ...ai.failures.map((f) => `- ${f}`)] : []),
      ]
    : ['**Not executed.** No AI provider credential was available for this run, so there is no measured extraction accuracy, extraction time or correction count. Run `npm run benchmark -- --ai` to measure them.']),
  '',
  '## Reading these numbers',
  '',
  '- The dataset is small, synthetic and cleanly printed. Results on real invoices will differ and must be measured separately.',
  '- The expected results and the rules were written by the same author. A full score shows that the rules behave as designed, not that they cover every real invoice.',
  '- Manual entry time has not been measured. [BENCHMARKING.md](BENCHMARKING.md) explains how to measure it. No time saving is claimed until then.',
  '',
].join('\n');
writeFileSync('docs/BENCHMARK_RESULTS.md', report);
console.log(report);
