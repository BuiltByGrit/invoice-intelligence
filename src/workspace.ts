import hashes from '../samples/hashes.json';
import { SAMPLES } from '../samples/definitions';
import recordedJson from '../samples/recorded.json';
import { invoicesCsv, lineItemsCsv } from '../shared/csv';
import { checkFile, safeFileName, sha256Hex } from '../shared/files';
import type { AuditEvent, Extraction, InvoiceData, InvoiceRecord, Metrics } from '../shared/types';
import {
  applyCorrections,
  computeMetrics,
  createRecord,
  decide,
  evaluate,
  recordExtraction,
  type Change,
  type Decision,
} from '../shared/workflow';

export type Stage = 'receiving' | 'reading';
export type ExportKind = 'invoices' | 'line-items';

export interface Overview {
  invoices: InvoiceRecord[];
  metrics: Metrics;
}

/** One interface, two storage backends. The screens never know which one they are using. */
export interface Workspace {
  readonly mode: 'demo' | 'live';
  overview(): Promise<Overview>;
  detail(id: string): Promise<{ invoice: InvoiceRecord; events: AuditEvent[] }>;
  history(): Promise<AuditEvent[]>;
  process(file: File, onStage: (stage: Stage) => void): Promise<InvoiceRecord>;
  retry(id: string): Promise<InvoiceRecord>;
  save(record: InvoiceRecord, data: InvoiceData, confirmed: string[]): Promise<InvoiceRecord>;
  decide(record: InvoiceRecord, decision: Decision, reason: string): Promise<InvoiceRecord>;
  remove(id: string): Promise<void>;
  document(id: string): Promise<Blob>;
  exportCsv(kind: ExportKind): Promise<string>;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const recorded = recordedJson as { source: string | null; extractions: Record<string, Extraction> };
/** What the demonstration replays: recorded AI output when there is some, otherwise the dataset's reference values. */
export const DEMO_SOURCE = recorded.source;

const STORAGE_KEY = 'invoice-intelligence-demo-v1';
interface DemoState {
  records: InvoiceRecord[];
  events: AuditEvent[];
}

/**
 * The public demonstration. Everything stays in this browser tab: no request leaves the page
 * except to download the sample files, so visitors can never see each other's activity.
 */
export class DemoWorkspace implements Workspace {
  readonly mode = 'demo';
  private state: DemoState;

  constructor(private readonly storage: Storage = sessionStorage) {
    this.state = { records: [], events: [] };
    try {
      const saved = JSON.parse(storage.getItem(STORAGE_KEY) ?? 'null') as DemoState | null;
      if (Array.isArray(saved?.records) && Array.isArray(saved.events)) this.state = saved;
    } catch {
      // Unreadable or blocked storage: start with an empty demonstration.
    }
  }

  private commit({ record, events }: Change) {
    const index = this.state.records.findIndex((r) => r.id === record.id);
    if (index < 0) this.state.records.push(record);
    else this.state.records[index] = record;
    this.state.events.push(...events);
    this.persist();
    return structuredClone(record);
  }
  private persist() {
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // The demonstration still works for as long as the page is open.
    }
  }
  private find(id: string) {
    const record = this.state.records.find((r) => r.id === id);
    if (!record) throw new ApiError(404, 'Invoice not found.');
    return record;
  }
  private actor = () => ({ name: 'demo visitor' as const, now: new Date() });

  reset() {
    this.state = { records: [], events: [] };
    this.persist();
  }
  async overview() {
    const invoices = structuredClone(this.state.records).reverse();
    return { invoices, metrics: computeMetrics(invoices) };
  }
  async detail(id: string) {
    const record = this.find(id);
    const invoice = record.status === 'needs_review' ? evaluate(record, this.state.records, new Date()) : record;
    return { invoice: structuredClone(invoice), events: this.state.events.filter((e) => e.invoiceId === id).reverse() };
  }
  async history() {
    return [...this.state.events].reverse();
  }
  async process(file: File, onStage: (stage: Stage) => void) {
    onStage('receiving');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const check = checkFile(bytes);
    if (!check.ok) throw new ApiError(check.status, check.message);
    const started = performance.now();
    const sha256 = await sha256Hex(bytes);
    const sample = SAMPLES.find((s) => (hashes as Record<string, string>)[s.id] === sha256);
    if (!sample) {
      throw new ApiError(422, 'Demonstration mode works with the sample invoices only. Your file was not uploaded or stored.');
    }
    onStage('reading');
    const actor = this.actor();
    const received = createRecord({ name: safeFileName(file.name), type: check.type, size: bytes.length, sha256 }, actor);
    const extraction = structuredClone(recorded.extractions[sample.id] ?? sample.truth);
    const source = DEMO_SOURCE ? `demo replay of ${DEMO_SOURCE}` : 'demo reference data';
    const change = recordExtraction(received.record, extraction, source, 0, this.state.records, new Date());
    change.record.processingMs = performance.now() - started;
    return this.commit({ record: change.record, events: [...received.events, ...change.events] });
  }
  async retry(id: string) {
    return this.find(id);
  }
  async save(record: InvoiceRecord, data: InvoiceData, confirmed: string[]) {
    return this.commit(applyCorrections(this.find(record.id), data, confirmed, this.state.records, this.actor()));
  }
  async decide(record: InvoiceRecord, decision: Decision, reason: string) {
    return this.commit(decide(this.find(record.id), decision, reason, this.state.records, this.actor()));
  }
  async remove(id: string) {
    this.state.records = this.state.records.filter((r) => r.id !== id);
    this.state.events = this.state.events.filter((e) => e.invoiceId !== id);
    this.persist();
  }
  async document(id: string) {
    const { sha256 } = this.find(id);
    const sample = SAMPLES.find((s) => (hashes as Record<string, string>)[s.id] === sha256)!;
    return (await fetchSample(sample.file)).slice(0, undefined, this.find(id).mimeType);
  }
  async exportCsv(kind: ExportKind) {
    return kind === 'invoices' ? invoicesCsv(this.state.records) : lineItemsCsv(this.state.records);
  }
}

export async function fetchSample(file: string): Promise<File> {
  const response = await fetch(`/samples/${file}`);
  if (!response.ok) throw new ApiError(response.status, 'The sample invoice could not be loaded.');
  const blob = await response.blob();
  return new File([blob], file, { type: blob.type });
}

async function request(method: string, path: string, body?: BodyInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, { method, body });
  } catch {
    throw new ApiError(0, 'The server could not be reached. Check your connection and try again.');
  }
  if (!response.ok) {
    const message = await response.json().then((b: { error?: string }) => b.error).catch(() => undefined);
    throw new ApiError(response.status, message ?? 'Something went wrong. Try again.');
  }
  return response;
}
const json = async <T>(method: string, path: string, body?: unknown): Promise<T> =>
  (await request(method, path, body === undefined ? undefined : JSON.stringify(body))).json() as Promise<T>;
type One = { invoice: InvoiceRecord };

export class LiveWorkspace implements Workspace {
  readonly mode = 'live';
  async overview() {
    const [{ invoices }, metrics] = await Promise.all([
      json<{ invoices: InvoiceRecord[] }>('GET', '/invoices'),
      json<Metrics>('GET', '/metrics'),
    ]);
    return { invoices, metrics };
  }
  detail = (id: string) => json<{ invoice: InvoiceRecord; events: AuditEvent[] }>('GET', `/invoices/${id}`);
  history = async () => (await json<{ events: AuditEvent[] }>('GET', '/history')).events;
  async process(file: File, onStage: (stage: Stage) => void) {
    onStage('receiving');
    const check = checkFile(new Uint8Array(await file.arrayBuffer()));
    if (!check.ok) throw new ApiError(check.status, check.message);
    const response = await request('POST', `/invoices?name=${encodeURIComponent(file.name)}`, file);
    const { invoice } = (await response.json()) as One;
    onStage('reading');
    return this.retry(invoice.id);
  }
  retry = async (id: string) => (await json<One>('POST', `/invoices/${id}/extract`)).invoice;
  save = async ({ id, revision }: InvoiceRecord, data: InvoiceData, confirmed: string[]) =>
    (await json<One>('PUT', `/invoices/${id}`, { revision, data, confirmed })).invoice;
  decide = async ({ id, revision }: InvoiceRecord, decision: Decision, reason: string) =>
    (await json<One>('POST', `/invoices/${id}/decision`, { revision, decision, reason })).invoice;
  remove = async (id: string) => void (await request('DELETE', `/invoices/${id}`));
  document = async (id: string) => (await request('GET', `/invoices/${id}/document`)).blob();
  exportCsv = async (kind: ExportKind) => (await request('GET', `/export/${kind}.csv`)).text();
}

export interface Session {
  available: boolean;
  authenticated: boolean;
  provider: string | null;
  retentionDays: number | null;
}
export const getSession = () => json<Session>('GET', '/session');
export const signIn = (accessKey: string) => json('POST', '/session', { accessKey });
export const signOut = () => json('DELETE', '/session');
