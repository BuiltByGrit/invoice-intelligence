import { Hono, type Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { secureHeaders } from 'hono/secure-headers';
import { z } from 'zod';
import { invoicesCsv, lineItemsCsv } from '../shared/csv';
import { checkFile, MAX_FILE_BYTES, safeFileName, sha256Hex } from '../shared/files';
import { invoiceDataSchema, normalizeData } from '../shared/schema';
import type { InvoiceData, InvoiceRecord } from '../shared/types';
import {
  applyCorrections,
  createRecord,
  decide,
  evaluate,
  recordExtraction,
  recordFailure,
  WorkflowError,
  type Actor,
} from '../shared/workflow';
import { checkAccessKey, COOKIE, createSession, MIN_KEY_LENGTH, sessionCookie, verifySession } from './auth';
import type { Env } from './env';
import { selectProvider } from './providers';
import { ProviderError } from './providers/types';
import { Store } from './store';

type App = { Bindings: Env; Variables: { store: Store } };
type Ctx = Context<App>;

/**
 * An extraction still marked as running after this long was interrupted and may be retried.
 * Longer than two attempts at the 120 s maximum timeout, so a live call is never paid for twice.
 */
const STALE_MS = 5 * 60_000;

/** Cloudflare's free Workers AI allowance per UTC day. Configuration can lower this ceiling but never raise it. */
const FREE_NEURONS_PER_DAY = 10_000;
const dailyLimits = (env: Env) => ({
  calls: Number(env.DAILY_EXTRACTION_LIMIT ?? 50),
  neurons: Math.min(Number(env.DAILY_NEURON_LIMIT ?? 5_000), FREE_NEURONS_PER_DAY),
});

class HttpError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 422 | 429 | 503,
    message: string,
  ) {
    super(message);
  }
}

const app = new Hono<App>().basePath('/api');
const owner = (): Actor => ({ name: 'owner', now: new Date() });

app.use(
  secureHeaders({
    contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], sandbox: [] },
    xFrameOptions: 'DENY',
    referrerPolicy: 'no-referrer',
  }),
);
app.use(async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
});

app.onError((error, c) => {
  if (error instanceof HttpError) return c.json({ error: error.message }, error.status);
  if (error instanceof WorkflowError) return c.json({ error: error.message, code: error.code }, error.code === 'conflict' ? 409 : 422);
  // Log the failure class only: messages could contain invoice content.
  console.error('Unhandled error', error.name);
  return c.json({ error: 'Something went wrong. Try again.' }, 500 as never);
});
app.notFound((c) => c.json({ error: 'Not found' }, 404));

const workspaceReady = (env: Env): env is Env & { DB: D1Database; OWNER_ACCESS_KEY: string } =>
  !!env.DB && (env.OWNER_ACCESS_KEY?.length ?? 0) >= MIN_KEY_LENGTH;

async function limit(c: Ctx, limiter: RateLimit | undefined, scope: string) {
  if (!limiter) return;
  const { success } = await limiter.limit({ key: `${scope}:${c.req.header('CF-Connecting-IP') ?? 'local'}` });
  if (!success) throw new HttpError(429, 'Too many requests. Wait a minute and try again.');
}

/** Stop reading as soon as the limit is passed, whatever Content-Length claims. */
async function readBody(c: Ctx, max: number): Promise<Uint8Array> {
  if (Number(c.req.header('Content-Length') ?? 0) > max) throw new HttpError(413, 'The request is too large.');
  const reader = c.req.raw.body?.getReader();
  if (!reader) return new Uint8Array();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = (await reader.read()) as ReadableStreamReadResult<Uint8Array>;
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      throw new HttpError(413, 'The request is too large.');
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

async function readJson<T>(c: Ctx, schema: z.ZodType<T>): Promise<T> {
  const bytes = await readBody(c, 256 * 1024);
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new HttpError(400, 'The request is not valid JSON.');
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new HttpError(400, 'The request contains invalid values.');
  return parsed.data;
}

// SameSite=Strict already stops cross-site requests carrying the session; this rejects them outright.
app.use(async (c, next) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.req.header('Origin') !== new URL(c.req.url).origin) {
    throw new HttpError(403, 'Cross-origin requests are not allowed.');
  }
  await next();
});

const signedIn = async (c: Ctx) =>
  workspaceReady(c.env) && (await verifySession(getCookie(c, COOKIE), c.env.OWNER_ACCESS_KEY));

app.get('/session', async (c) => {
  await limit(c, c.env.API_LIMIT, 'session');
  const authenticated = await signedIn(c);
  return c.json({
    available: workspaceReady(c.env),
    authenticated,
    // Configuration is disclosed to the owner only.
    provider: authenticated ? (selectProvider(c.env)?.id ?? null) : null,
    retentionDays: authenticated ? retentionDays(c.env) : null,
  });
});

app.post('/session', async (c) => {
  await limit(c, c.env.LOGIN_LIMIT, 'login');
  if (!workspaceReady(c.env)) throw new HttpError(503, 'The private workspace is not configured on this deployment.');
  const { accessKey } = await readJson(c, z.object({ accessKey: z.string().max(512) }));
  if (!(await checkAccessKey(accessKey, c.env.OWNER_ACCESS_KEY))) throw new HttpError(401, 'That access key is not correct.');
  c.header('Set-Cookie', sessionCookie(await createSession(c.env.OWNER_ACCESS_KEY)));
  return c.json({ ok: true });
});

app.delete('/session', (c) => {
  c.header('Set-Cookie', sessionCookie(''));
  return c.json({ ok: true });
});

// Everything below handles private invoices.
const secured = new Hono<App>();
secured.use(async (c, next) => {
  await limit(c, c.env.API_LIMIT, 'api');
  if (!workspaceReady(c.env)) throw new HttpError(503, 'The private workspace is not configured on this deployment.');
  if (!(await signedIn(c))) throw new HttpError(401, 'Sign in to continue.');
  c.set('store', new Store(c.env.DB));
  await next();
});

async function load(c: Ctx, id: string): Promise<InvoiceRecord> {
  const record = z.uuid().safeParse(id).success ? await c.var.store.get(id) : null;
  if (!record) throw new HttpError(404, 'Invoice not found.');
  return record;
}
const candidatesFor = (c: Ctx, r: InvoiceRecord, data: InvoiceData | null) => c.var.store.candidates(r.id, r.sha256, data);
const checkRevision = (r: InvoiceRecord, revision: number) => {
  if (r.revision !== revision) throw new WorkflowError('conflict', 'This invoice changed while you were working. Reload it and try again.');
};

secured.get('/invoices', async (c) => c.json({ invoices: await c.var.store.list() }));
secured.get('/metrics', async (c) => c.json(await c.var.store.metrics()));
secured.get('/history', async (c) => c.json({ events: await c.var.store.history() }));

secured.post('/invoices', async (c) => {
  const bytes = await readBody(c, MAX_FILE_BYTES);
  const check = checkFile(bytes);
  if (!check.ok) throw new HttpError(check.status, check.message);
  const change = createRecord(
    { name: safeFileName(c.req.query('name') ?? ''), type: check.type, size: bytes.length, sha256: await sha256Hex(bytes) },
    owner(),
  );
  await c.var.store.insert(change, bytes);
  return c.json({ invoice: change.record }, 201);
});

secured.get('/invoices/:id', async (c) => {
  const record = await load(c, c.req.param('id'));
  const fresh =
    record.status === 'needs_review' ? evaluate(record, await candidatesFor(c, record, record.current), new Date()) : record;
  return c.json({ invoice: fresh, events: await c.var.store.history(record.id) });
});

secured.get('/invoices/:id/document', async (c) => {
  const record = await load(c, c.req.param('id'));
  const bytes = await c.var.store.document(record.id);
  if (!bytes) throw new HttpError(404, 'The original document is no longer stored.');
  // Attachment plus the sandboxing CSP above: the document can never run in this origin.
  return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
    'Content-Type': record.mimeType,
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(record.fileName)}`,
  });
});

secured.post('/invoices/:id/extract', async (c) => {
  await limit(c, c.env.EXTRACT_LIMIT, 'extract');
  const store = c.var.store;
  const record = await load(c, c.req.param('id'));
  const stale = record.status === 'extracting' && Date.now() - Date.parse(record.updatedAt) > STALE_MS;
  if (record.status !== 'uploaded' && record.status !== 'extraction_failed' && !stale) {
    throw new WorkflowError('invalid_state', 'This invoice has already been processed.');
  }
  const fail = async (from: InvoiceRecord, reason: string) => {
    const change = recordFailure(from, reason, await candidatesFor(c, from, null), new Date());
    await store.save(change, from.revision);
    return c.json({ invoice: change.record });
  };
  const provider = selectProvider(c.env);
  if (!provider) return fail(record, 'No AI provider is configured. Enter the invoice details manually.');
  const bytes = await store.document(record.id);
  if (!bytes) return fail(record, 'The original document is no longer stored.');

  // Claim the invoice first, so two requests can never both pay for the same extraction.
  const now = new Date();
  const claimed: InvoiceRecord = { ...record, status: 'extracting', revision: record.revision + 1, updatedAt: now.toISOString() };
  await store.save({ record: claimed, events: [] }, record.revision);
  if (!(await store.reserveExtraction(dailyLimits(c.env), provider.maxNeurons, now))) {
    return fail(claimed, 'The daily limit for AI extraction has been reached. Try again tomorrow or enter the details manually.');
  }

  const started = Date.now();
  try {
    const { extraction, usage } = await provider.extract({ bytes, type: record.mimeType as 'application/pdf' });
    await store.settleNeurons(provider.maxNeurons, usage.neurons, now);
    const others = await candidatesFor(c, claimed, extraction.data);
    const change = recordExtraction(claimed, extraction, provider.id, Date.now() - started, others, new Date());
    await store.save(change, claimed.revision);
    return c.json({ invoice: change.record });
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    console.warn('Extraction failed', error.kind);
    // Unknown usage, such as after a timeout, keeps the full reservation.
    if (error.neurons != null) await store.settleNeurons(provider.maxNeurons, error.neurons, now);
    return fail(claimed, error.message);
  }
});

secured.put('/invoices/:id', async (c) => {
  const body = await readJson(
    c,
    z.object({ revision: z.number().int(), data: invoiceDataSchema, confirmed: z.array(z.string().max(80)).max(200) }),
  );
  const record = await load(c, c.req.param('id'));
  checkRevision(record, body.revision);
  const others = await candidatesFor(c, record, normalizeData(body.data));
  const change = applyCorrections(record, body.data, body.confirmed, others, owner());
  if (change.events.length) await c.var.store.save(change, record.revision);
  return c.json({ invoice: change.record });
});

secured.post('/invoices/:id/decision', async (c) => {
  const body = await readJson(
    c,
    z.object({ revision: z.number().int(), decision: z.enum(['approve', 'reject', 'reopen']), reason: z.string().max(1000) }),
  );
  const record = await load(c, c.req.param('id'));
  checkRevision(record, body.revision);
  const change = decide(record, body.decision, body.reason, await candidatesFor(c, record, record.current), owner());
  await c.var.store.save(change, record.revision);
  return c.json({ invoice: change.record });
});

secured.delete('/invoices/:id', async (c) => {
  await c.var.store.remove(await load(c, c.req.param('id')), new Date());
  return c.json({ ok: true });
});

secured.get('/export/:file{invoices.csv|line-items.csv}', async (c) => {
  const file = c.req.param('file');
  const records = await c.var.store.approved();
  return c.body(file === 'invoices.csv' ? invoicesCsv(records) : lineItemsCsv(records), 200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${file}"`,
  });
});

app.route('/', secured);

const retentionDays = (env: Env) => Math.max(1, Number(env.DOCUMENT_RETENTION_DAYS) || 90);

export default {
  fetch: app.fetch,
  async scheduled(_event, env) {
    if (!env.DB) return;
    const now = new Date();
    await new Store(env.DB).purgeDocuments(new Date(now.getTime() - retentionDays(env) * 86_400_000), now);
  },
} satisfies ExportedHandler<Env>;
