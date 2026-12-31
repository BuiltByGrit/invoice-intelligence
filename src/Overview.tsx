import { useCallback, useEffect, useRef, useState } from 'react';
import { SAMPLES } from '../samples/definitions';
import { formatMoney } from '../shared/money';
import type { InvoiceRecord, InvoiceStatus } from '../shared/types';
import { countStatus } from '../shared/validation';
import { download, formatDuration, Icon, Link, navigate, StatusPill } from './ui';
import { fetchSample, type DemoWorkspace, type ExportKind, type Overview as Data, type Session, type Stage, type Workspace } from './workspace';

interface Progress {
  name: string;
  index: number;
  count: number;
  stage: Stage;
}
const FILTERS: [string, InvoiceStatus[] | null][] = [
  ['All', null],
  ['Needs review', ['needs_review', 'extraction_failed', 'uploaded', 'extracting']],
  ['Approved', ['approved']],
  ['Rejected', ['rejected']],
];

export function Overview({ workspace, base, session }: { workspace: Workspace; base: string; session: Session | null }) {
  const demo = workspace.mode === 'demo';
  const [data, setData] = useState<Data | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [filter, setFilter] = useState(0);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLElement>(null);

  const refresh = useCallback(
    () => workspace.overview().then(setData, (e: Error) => setErrors([e.message])),
    [workspace],
  );
  useEffect(() => void refresh(), [refresh]);

  async function run(files: { name: string; load: () => Promise<File> }[], open: boolean) {
    if (progress || !files.length) return;
    setErrors([]);
    const failures: string[] = [];
    let last: InvoiceRecord | null = null;
    for (const [i, file] of files.entries()) {
      const update = (stage: Stage) => setProgress({ name: file.name, index: i + 1, count: files.length, stage });
      update('receiving');
      try {
        last = await workspace.process(await file.load(), update);
      } catch (e) {
        failures.push(`${file.name}: ${(e as Error).message}`);
      }
    }
    setProgress(null);
    setErrors(failures);
    await refresh();
    if (open && files.length === 1 && last) navigate(`${base}/invoice/${last.id}`);
    else if (last) list.current?.scrollIntoView({ block: 'start' });
  }
  const upload = (files: FileList | null) => void run([...(files ?? [])].map((f) => ({ name: f.name, load: async () => f })), true);
  const samples = (chosen: typeof SAMPLES, open: boolean) =>
    void run(chosen.map((s) => ({ name: s.file, load: () => fetchSample(s.file) })), open);
  const exportCsv = (kind: ExportKind) =>
    workspace.exportCsv(kind).then((csv) => download(`${demo ? 'demo-' : ''}${kind}.csv`, csv), (e: Error) => setErrors([e.message]));

  const invoices = data?.invoices ?? [];
  const metrics = data?.metrics;
  const statuses = FILTERS[filter]![1];
  const shown = statuses ? invoices.filter((r) => statuses.includes(r.status)) : invoices;
  const tiles: [string, string][] = metrics
    ? [
        ['Processed', String(metrics.processed)],
        ['Approved', String(metrics.approved)],
        ['Needs review', String(metrics.needsReview)],
        ['Duplicates', String(metrics.duplicates)],
        ['Validation failures', String(metrics.validationFailures)],
        [demo ? 'Average check time' : 'Average processing time', formatDuration(metrics.averageProcessingMs)],
      ]
    : [];

  return (
    <>
      <div className="intro">
        <h1>{demo ? 'Accounts payable, without the retyping' : 'Invoices'}</h1>
        <p>
          {demo
            ? 'AI reads each invoice, fixed rules check the arithmetic and look for duplicates, and a person approves the result before it is exported.'
            : session?.provider
              ? `Read by ${session.provider.split(':')[1]}. Original documents are deleted after ${session.retentionDays} days.`
              : 'No AI provider is configured. Uploaded invoices can be entered manually.'}
        </p>
        {demo && (
          <div className="actions">
            <button className="btn" disabled={!!progress} onClick={() => { (workspace as DemoWorkspace).reset(); samples(SAMPLES, false); }}>
              {invoices.length ? 'Run the demonstration again' : 'Run the demonstration'} <Icon name="arrow" />
            </button>
          </div>
        )}
      </div>

      <div aria-live="polite">
        {progress && (
          <div className="progress card">
            <div>
              <strong>{progress.count > 1 ? `Invoice ${progress.index} of ${progress.count}` : progress.name}</strong>
              <span>{progress.stage === 'receiving' ? 'Receiving and fingerprinting the file' : demo ? 'Loading the prepared result and running checks' : 'AI is reading the invoice. This can take up to a minute.'}</span>
            </div>
            <progress max={progress.count * 2} value={(progress.index - 1) * 2 + (progress.stage === 'reading' ? 1 : 0.3)} aria-label="Processing progress" />
          </div>
        )}
      </div>
      {errors.length > 0 && <div className="error" role="alert">{errors.map((e) => <p key={e}>{e}</p>)}</div>}

      <dl className="metrics" aria-label={demo ? 'Demonstration metrics' : 'Workspace metrics'}>
        {tiles.map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>
      {demo && <p className="hint">Counted from this demonstration session only. The time covers fingerprinting, checks and duplicate screening, not AI extraction.</p>}

      <section className="card list" ref={list} aria-labelledby="invoices-title">
        <div className="card-head">
          <h2 id="invoices-title">{demo ? 'Sample invoices processed' : 'All invoices'}</h2>
          <div className="card-actions">
            <button className="btn small secondary" disabled={!metrics?.approved} onClick={() => void exportCsv('invoices')}><Icon name="download" /> Invoices CSV</button>
            <button className="btn small secondary" disabled={!metrics?.approved} onClick={() => void exportCsv('line-items')}><Icon name="download" /> Line items CSV</button>
          </div>
        </div>
        <div className="filters" role="group" aria-label="Filter by status">
          {FILTERS.map(([label], i) => (
            <button key={label} aria-pressed={filter === i} onClick={() => setFilter(i)}>{label}</button>
          ))}
        </div>
        {shown.length ? (
          <table className="invoices">
            <thead>
              <tr><th>Vendor</th><th>Invoice</th><th>Date</th><th className="num">Total</th><th>Checks</th><th>Duplicate</th><th>Status</th></tr>
            </thead>
            <tbody>{shown.map((r) => <Row key={r.id} r={r} base={base} />)}</tbody>
          </table>
        ) : (
          <p className="empty">{invoices.length ? 'No invoices have this status.' : demo ? 'Run the demonstration, or process one sample below.' : 'Upload an invoice to begin.'}</p>
        )}
        {!metrics?.approved && invoices.length > 0 && <p className="hint left">Approve an invoice to export it.</p>}
      </section>

      <div className={demo ? 'split' : ''}>
        <section
          className={`drop ${dragging ? 'over' : ''}`}
          aria-labelledby="upload-title"
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); upload(e.dataTransfer.files); }}
        >
          <Icon name="upload" />
          <h2 id="upload-title">Upload an invoice</h2>
          <p>Drop a PDF, PNG or JPG here, up to 4 MB.</p>
          <button className="btn secondary" disabled={!!progress} onClick={() => input.current?.click()}>Choose a file</button>
          <input ref={input} type="file" hidden multiple={!demo} accept="application/pdf,image/png,image/jpeg" aria-label="Invoice file" onChange={(e) => { upload(e.target.files); e.target.value = ''; }} />
          {demo && <p className="hint">The demonstration accepts the sample files only. Download one from the list to try it.</p>}
        </section>
        {demo && (
          <section className="card samples" aria-labelledby="samples-title">
            <h2 id="samples-title">Sample invoices</h2>
            <ul>
              {SAMPLES.map((s) => (
                <li key={s.id}>
                  <div><strong>{s.title}</strong><span>{s.teaches}</span></div>
                  <a className="icon-button" href={`/samples/${s.file}`} download aria-label={`Download ${s.title}`}><Icon name="download" /></a>
                  <button className="btn small secondary" disabled={!!progress} aria-label={`Process ${s.title}`} onClick={() => samples([s], true)}>Process</button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </>
  );
}

function Row({ r, base }: { r: InvoiceRecord; base: string }) {
  const href = `${base}/invoice/${r.id}`;
  const failed = countStatus(r.checks, 'failed');
  const warnings = countStatus(r.checks, 'warning');
  const kind = r.duplicates[0]?.kind;
  return (
    <tr onClick={(e) => { if (!(e.target as Element).closest('a')) navigate(href); }}>
      <td data-label="Vendor"><Link href={href}>{r.current ? (r.current.vendorName ?? 'Vendor missing') : r.fileName}</Link></td>
      <td data-label="Invoice">{r.current ? (r.current.invoiceNumber ?? <em>Missing</em>) : '—'}</td>
      <td data-label="Date">{r.current?.invoiceDate ?? '—'}</td>
      <td data-label="Total" className="num">{formatMoney(r.current?.total ?? null, r.current?.currency)}</td>
      <td data-label="Checks">
        {r.current ? (
          <span className={`tally ${failed ? 'failed' : warnings ? 'warning' : 'passed'}`}>
            {failed ? `${failed} failed` : warnings ? `${warnings} warning${warnings > 1 ? 's' : ''}` : 'All passed'}
          </span>
        ) : '—'}
      </td>
      <td data-label="Duplicate">{kind ? <span className={`tally ${kind === 'exact' ? 'failed' : 'warning'}`}>{kind === 'exact' ? 'Exact' : 'Potential'}</span> : 'None found'}</td>
      <td data-label="Status"><StatusPill status={r.status} /></td>
    </tr>
  );
}
