import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatMoney } from '../shared/money';
import { TAX_TYPES, type AuditEvent, type InvoiceData, type InvoiceRecord, type LineItem, type TaxLine } from '../shared/types';
import { approvalGate, diffInvoice, emptyInvoice, type Decision } from '../shared/workflow';
import { countStatus } from '../shared/validation';
import { Events } from './History';
import { Preview } from './Preview';
import { CheckBadge, Dialog, fieldName, formatDuration, Icon, Link, navigate, StatusPill } from './ui';
import type { Workspace } from './workspace';

const sourceLabel = (source: string | null) =>
  !source ? 'Not yet read' : /^demo|^manual/.test(source) ? `From ${source}` : `Read by ${source.replace(/^anthropic:|^workers-ai:/, '')}`;

type Loaded = { invoice: InvoiceRecord; events: AuditEvent[] };

export function Review({ workspace, base, id }: { workspace: Workspace; base: string; id: string }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [draft, setDraft] = useState<InvoiceData>(emptyInvoice);
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<Decision | 'delete' | null>(null);

  const show = useCallback((next: Loaded) => {
    setLoaded(next);
    setDraft(next.invoice.current ?? emptyInvoice());
    setConfirmed([]);
  }, []);
  const reload = useCallback(() => workspace.detail(id).then(show, (e: Error) => setError(e.message)), [workspace, id, show]);
  useEffect(() => void reload(), [reload]);

  const invoice = loaded?.invoice;
  const edits = useMemo(() => (invoice ? diffInvoice(invoice.current ?? emptyInvoice(), draft) : []), [invoice, draft]);
  const dirty = edits.length > 0 || confirmed.length > 0;
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [dirty]);

  if (!loaded || !invoice) {
    return error ? (
      <div className="empty"><h1>{error}</h1><Link className="btn" href={base || '/'}>Back to invoices</Link></div>
    ) : (
      <p className="empty">Loading…</p>
    );
  }

  async function act(work: () => Promise<unknown>, done = '') {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await work();
      await reload();
      setNotice(done);
      setDialog(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const editable = invoice.status === 'needs_review' || invoice.status === 'extraction_failed';
  const unread = invoice.status === 'uploaded' || invoice.status === 'extracting' || invoice.status === 'extraction_failed';
  const gate = approvalGate(invoice);
  const failed = countStatus(invoice.checks, 'failed');
  const warnings = countStatus(invoice.checks, 'warning');

  return (
    <div className="review">
      <Link className="link back" href={base || '/'}><Icon name="back" /> All invoices</Link>
      <div className="review-head">
        <div>
          <h1>{invoice.current?.vendorName ?? (invoice.current ? 'Vendor missing' : invoice.fileName)}</h1>
          <p>
            {invoice.current && <>Invoice {invoice.current.invoiceNumber ?? 'number missing'} · {formatMoney(invoice.current.total, invoice.current.currency)} · </>}
            {sourceLabel(invoice.source)}
            {invoice.processingMs != null && workspace.mode === 'live' && ` in ${formatDuration(invoice.processingMs)}`}
          </p>
        </div>
        <StatusPill status={invoice.status} />
      </div>

      <div aria-live="polite">{notice && <p className="notice">{notice}</p>}</div>
      {error && !dialog && <p className="error" role="alert">{error}</p>}
      {unread && workspace.mode === 'live' && (
        <div className="error">
          <p>{invoice.failureReason ?? 'This invoice has not been read yet.'}</p>
          <button className="btn small" disabled={busy} onClick={() => void act(() => workspace.retry(id))}>{busy ? 'Reading…' : 'Read with AI'}</button>
        </div>
      )}

      <div className="columns">
        <Preview workspace={workspace} invoice={invoice} />
        <div className="panels">
          {invoice.current && (
            <section className="card" aria-labelledby="checks-title">
              <div className="card-head">
                <h2 id="checks-title">Financial checks</h2>
                <span className="summary">{failed} failed, {warnings} warning{warnings === 1 ? '' : 's'}</span>
              </div>
              <ul className="checks">
                {[...invoice.checks].sort((a, b) => 'fwp'.indexOf(a.status[0]!) - 'fwp'.indexOf(b.status[0]!)).map((c) => (
                  <li key={c.id}>
                    <CheckBadge status={c.status} />
                    <div><strong>{c.label}</strong><p>{c.explanation}</p></div>
                  </li>
                ))}
              </ul>
              {dirty && <p className="hint left">These results are for the saved values. Save your corrections to run the checks again.</p>}
            </section>
          )}

          <section className="card" aria-labelledby="duplicates-title">
            <h2 id="duplicates-title">Duplicate screening</h2>
            {invoice.duplicates.length ? (
              <ul className="duplicates">
                {invoice.duplicates.map((d) => (
                  <li key={d.invoiceId}>
                    <span className={`badge ${d.kind === 'exact' ? 'failed' : 'warning'}`}>{d.kind === 'exact' ? 'Exact' : 'Potential'}</span>
                    <div>
                      <Link href={`${base}/invoice/${d.invoiceId}`}>{d.vendorName ?? d.fileName}, {d.invoiceNumber ?? 'no number'}</Link>
                      <p>{d.reasons.join(', ')}. {d.invoiceDate ?? 'No date'}, {formatMoney(d.total, d.currency)}.</p>
                    </div>
                    <StatusPill status={d.status} />
                  </li>
                ))}
              </ul>
            ) : (
              <p>No earlier invoice has the same file, or the same vendor, number, date and amount details.</p>
            )}
          </section>

          <form
            className="card fields"
            aria-labelledby="fields-title"
            onSubmit={(e) => {
              e.preventDefault();
              void act(() => workspace.save(invoice, draft, confirmed), 'Saved. All checks were run again.');
            }}
          >
            <div className="card-head">
              <h2 id="fields-title">Invoice details</h2>
              {editable && <button className="btn small" disabled={!dirty || busy}>Save and re-check</button>}
            </div>
            <Fields invoice={invoice} draft={draft} setDraft={setDraft} editable={editable && !busy} confirmed={confirmed} setConfirmed={setConfirmed} />
          </form>

          <section className="card" aria-labelledby="audit-title">
            <h2 id="audit-title">Audit trail</h2>
            <Events events={loaded.events} />
          </section>
          <button className="link danger" onClick={() => { setError(''); setDialog('delete'); }}>Delete this invoice</button>
        </div>
      </div>

      <div className="decision">
        <div className="wrap">
          {invoice.status === 'needs_review' || invoice.status === 'extraction_failed' ? (
            <>
              <p>
                {dirty ? 'Save your corrections before deciding.' : gate.blockers.length ? gate.blockers.join(' ') : gate.exceptions.length ? `Approval needs a reason: ${gate.exceptions.join('; ')}.` : 'Ready for your decision.'}
              </p>
              <button className="btn secondary" disabled={busy || dirty} onClick={() => { setError(''); setDialog('reject'); }}>Reject</button>
              <button
                className="btn"
                disabled={busy || dirty || gate.blockers.length > 0}
                onClick={() => {
                  setError('');
                  if (gate.exceptions.length) setDialog('approve');
                  else void act(() => workspace.decide(invoice, 'approve', ''), 'Approved and available for export.');
                }}
              >
                Approve
              </button>
            </>
          ) : invoice.decidedAt ? (
            <>
              <p>{invoice.status === 'approved' ? 'Approved and available for export.' : 'Rejected. It is not exported.'}</p>
              <button className="btn secondary" disabled={busy} onClick={() => { setError(''); setDialog('reopen'); }}>Reopen</button>
            </>
          ) : (
            <p>Read the invoice before deciding.</p>
          )}
        </div>
      </div>

      {dialog === 'delete' ? (
        <Dialog title="Delete this invoice?" onClose={() => setDialog(null)}>
          <p>The document, invoice details and audit trail are removed permanently.</p>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="dialog-actions">
            <button className="btn secondary" onClick={() => setDialog(null)}>Cancel</button>
            <button
              className="btn"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                workspace.remove(id).then(() => navigate(base || '/'), (e: Error) => { setError(e.message); setBusy(false); });
              }}
            >
              Delete
            </button>
          </div>
        </Dialog>
      ) : dialog ? (
        <ReasonDialog
          decision={dialog}
          exceptions={gate.exceptions}
          error={error}
          busy={busy}
          onClose={() => setDialog(null)}
          onSubmit={(reason) =>
            void act(
              () => workspace.decide(invoice, dialog, reason),
              { approve: 'Approved with a recorded exception.', reject: 'Rejected.', reopen: 'Reopened for review.' }[dialog],
            )
          }
        />
      ) : null}
    </div>
  );
}

function ReasonDialog(props: { decision: Decision; exceptions: string[]; error: string; busy: boolean; onClose: () => void; onSubmit: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  const title = { approve: 'Approve with an exception', reject: 'Reject this invoice', reopen: 'Reopen this invoice' }[props.decision];
  return (
    <Dialog title={title} onClose={props.onClose}>
      <form onSubmit={(e) => { e.preventDefault(); props.onSubmit(reason); }}>
        {props.decision === 'approve' && <ul className="exceptions">{props.exceptions.map((x) => <li key={x}>{x}</li>)}</ul>}
        <label>
          Reason, kept in the audit trail
          <textarea required rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        {props.error && <p className="error" role="alert">{props.error}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn secondary" onClick={props.onClose}>Cancel</button>
          <button className="btn" disabled={props.busy || !reason.trim()}>{{ approve: 'Approve', reject: 'Reject', reopen: 'Reopen' }[props.decision]}</button>
        </div>
      </form>
    </Dialog>
  );
}

type TextField = 'vendorName' | 'vendorAddress' | 'invoiceNumber' | 'invoiceDate' | 'dueDate' | 'currency' | 'poNumber' | 'subtotal' | 'discount' | 'shipping' | 'taxNote' | 'total';
const DETAILS: TextField[] = ['vendorName', 'vendorAddress', 'invoiceNumber', 'poNumber', 'invoiceDate', 'dueDate', 'currency'];
const EXPECTED = new Set<string>(['vendorName', 'vendorAddress', 'invoiceNumber', 'invoiceDate', 'dueDate', 'currency', 'subtotal', 'total']);

function Fields({ invoice, draft, setDraft, editable, confirmed, setConfirmed }: {
  invoice: InvoiceRecord;
  draft: InvoiceData;
  setDraft: (d: InvoiceData) => void;
  editable: boolean;
  confirmed: string[];
  setConfirmed: (c: string[]) => void;
}) {
  const flagged = new Set(invoice.checks.filter((c) => c.status === 'failed').flatMap((c) => c.fields));
  const uncertain = (path: string) => invoice.uncertainFields.includes(path) && !confirmed.includes(path);
  const classes = (path: string, value: string | null, extra = '') =>
    `${extra} ${flagged.has(path) || (value == null && EXPECTED.has(path)) ? 'flag' : uncertain(path) ? 'unsure' : ''}`.trim();
  const confirm = (path: string) =>
    uncertain(path) && editable && (
      <button type="button" className="confirm" onClick={() => setConfirmed([...confirmed, path])}>Hard to read. Confirm it is correct</button>
    );

  const field = (key: TextField, numeric = false) => {
    const value = draft[key];
    const original = invoice.original?.[key] ?? null;
    return (
      <div key={key} className={classes(key, value, 'field')}>
        <label>
          <span>{fieldName(key)}{value == null && EXPECTED.has(key) && <em> Missing</em>}</span>
          <input
            className={numeric ? 'num' : ''}
            inputMode={numeric ? 'decimal' : undefined}
            placeholder={key.endsWith('Date') ? 'YYYY-MM-DD' : undefined}
            maxLength={key === 'vendorAddress' || key === 'taxNote' ? 500 : key === 'vendorName' ? 200 : key === 'currency' ? 10 : numeric || key.endsWith('Date') ? 40 : 100}
            readOnly={!editable}
            value={value ?? ''}
            onChange={(e) => setDraft({ ...draft, [key]: e.target.value || null })}
          />
        </label>
        {confirm(key)}
        {invoice.original && original !== value && <small>Originally read as {original ?? 'missing'}</small>}
      </div>
    );
  };
  const setLine = (i: number, patch: Partial<LineItem>) => setDraft({ ...draft, lineItems: draft.lineItems.map((l, n) => (n === i ? { ...l, ...patch } : l)) });
  const setTax = (i: number, patch: Partial<TaxLine>) => setDraft({ ...draft, taxes: draft.taxes.map((t, n) => (n === i ? { ...t, ...patch } : t)) });
  const cell = (path: string, label: string, value: string | null, set: (v: string | null) => void, numeric = true) => (
    <>
      <input
        className={classes(path, value, numeric ? 'num' : '')}
        inputMode={numeric ? 'decimal' : undefined}
        aria-label={`${fieldName(path)}`}
        title={label}
        maxLength={numeric ? 40 : 500}
        readOnly={!editable}
        value={value ?? ''}
        onChange={(e) => set(e.target.value || null)}
      />
      {confirm(path)}
    </>
  );
  const currencies = draft.currencyMentions.filter((c) => c !== draft.currency);

  return (
    <>
      <div className="grid">{DETAILS.map((k) => field(k))}</div>
      {currencies.length > 0 && (
        <p className="also">
          The document also names {currencies.join(', ')}.
          {editable && <button type="button" className="confirm" onClick={() => setDraft({ ...draft, currencyMentions: draft.currency ? [draft.currency] : [] })}>Confirm {draft.currency ?? 'no currency'} is payable</button>}
        </p>
      )}

      <h3>Line items</h3>
      {draft.lineItems.length > 0 && (
        <table className="lines">
          <thead><tr><th>Description</th><th className="num">Quantity</th><th className="num">Unit price</th><th className="num">Total</th>{editable && <th><span className="sr">Remove</span></th>}</tr></thead>
          <tbody>
            {draft.lineItems.map((l, i) => (
              <tr key={i}>
                <td data-label="Description">{cell(`lineItems.${i}.description`, 'Description', l.description, (description) => setLine(i, { description }), false)}</td>
                <td data-label="Quantity">{cell(`lineItems.${i}.quantity`, 'Quantity', l.quantity, (quantity) => setLine(i, { quantity }))}</td>
                <td data-label="Unit price">{cell(`lineItems.${i}.unitPrice`, 'Unit price', l.unitPrice, (unitPrice) => setLine(i, { unitPrice }))}</td>
                <td data-label="Total">{cell(`lineItems.${i}.total`, 'Total', l.total, (total) => setLine(i, { total }))}</td>
                {editable && <td><button type="button" className="icon-button" aria-label={`Remove line ${i + 1}`} onClick={() => setDraft({ ...draft, lineItems: draft.lineItems.filter((_, n) => n !== i) })}><Icon name="failed" /></button></td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editable && (
        <button type="button" className="link" onClick={() => setDraft({ ...draft, lineItems: [...draft.lineItems, { description: null, quantity: null, unitPrice: null, total: null }] })}><Icon name="plus" /> Add line</button>
      )}

      <h3>Tax and totals</h3>
      <div className="grid three">{(['subtotal', 'discount', 'shipping'] as const).map((k) => field(k, true))}</div>
      {draft.taxes.map((t, i) => (
        <div className="tax-row" key={i}>
          <label><span>Tax</span>
            <select disabled={!editable} value={t.type} onChange={(e) => setTax(i, { type: e.target.value as TaxLine['type'] })}>{TAX_TYPES.map((x) => <option key={x} value={x}>{x === 'OTHER' ? 'Other' : x}</option>)}</select>
          </label>
          <label><span>Rate %</span>{cell(`taxes.${i}.ratePercent`, 'Rate', t.ratePercent, (ratePercent) => setTax(i, { ratePercent }))}</label>
          <label><span>Amount</span>{cell(`taxes.${i}.amount`, 'Amount', t.amount, (amount) => setTax(i, { amount }))}</label>
          {editable && <button type="button" className="icon-button" aria-label={`Remove tax ${i + 1}`} onClick={() => setDraft({ ...draft, taxes: draft.taxes.filter((_, n) => n !== i) })}><Icon name="failed" /></button>}
        </div>
      ))}
      {editable && draft.taxes.length < 5 && (
        <button type="button" className="link" onClick={() => setDraft({ ...draft, taxes: [...draft.taxes, { type: 'HST', ratePercent: null, taxableAmount: null, amount: null }] })}><Icon name="plus" /> Add tax</button>
      )}
      <div className="grid">{field('taxNote')}{field('total', true)}</div>
    </>
  );
}
