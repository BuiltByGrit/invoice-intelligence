/** Summarises timings you recorded in a copy of benchmark/manual-template.csv. Blank rows are ignored, never estimated. */
import { readFileSync } from 'node:fs';

const path = process.argv[2];
if (!path) {
  console.error('Usage: npm run benchmark:manual -- path/to/your-timings.csv');
  process.exit(1);
}
const [header = '', ...lines] = readFileSync(path, 'utf8').replace(/^\ufeff/, '').trim().split(/\r?\n/);
const columns = header.split(',').map((c) => c.trim());
const rows = lines.map((l) => Object.fromEntries(l.split(',').map((v, i) => [columns[i] ?? '', v.trim()])));
const keys = ['manual_seconds', 'manual_errors', 'assisted_seconds', 'assisted_errors'] as const;
const complete = rows.filter((r) => keys.every((k) => /^\d+(\.\d+)?$/.test(r[k] ?? '')));
if (!complete.length) {
  console.error('No completed rows. Fill in all four measurements for at least one invoice.');
  process.exit(1);
}
const average = (k: (typeof keys)[number]) => complete.reduce((s, r) => s + Number(r[k]), 0) / complete.length;
const manual = average('manual_seconds');
const assisted = average('assisted_seconds');
console.log(`Invoices measured: ${complete.length} of ${rows.length}`);
console.log(`Manual entry:      ${manual.toFixed(1)} s and ${average('manual_errors').toFixed(2)} errors per invoice`);
console.log(`Assisted review:   ${assisted.toFixed(1)} s and ${average('assisted_errors').toFixed(2)} errors per invoice`);
console.log(`Difference:        ${(manual - assisted).toFixed(1)} s per invoice (${((100 * (manual - assisted)) / manual).toFixed(0)}% of manual time)`);
if (complete.length < 10) console.log('Fewer than 10 invoices were measured. Treat this as indicative and do not quote it.');
