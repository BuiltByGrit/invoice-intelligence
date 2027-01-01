import { env, SELF } from 'cloudflare:test';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSession, verifySession } from '../../worker/auth';
import type { Env } from '../../worker/env';
import worker from '../../worker/index';
import { workersAiProvider, type WorkersAiClient } from '../../worker/providers/workers-ai';
import type { AuditEvent, InvoiceData, InvoiceRecord } from '../../shared/types';

const bindings = env as unknown as Env & { MIGRATION: string; DB: D1Database; OWNER_ACCESS_KEY: string };
const ORIGIN = 'https://app.test';
const raw = {
  vendorName: 'Maple Ridge Ltd.', vendorAddress: 'Toronto, ON', invoiceNumber: 'INV-1', invoiceDate: '2026-09-01', dueDate: '2026-10-01',
  currency: 'CAD', currencyMentions: ['CAD'], poNumber: null,
  lineItems: [{ description: 'Paper', quantity: '2', unitPrice: '$50.00', total: '$100.00' }],
  subtotal: '$100.00', discount: null, shipping: null, taxes: [{ type: 'HST', ratePercent: '13%', taxableAmount: null, amount: '$13.00' }],
  taxNote: null, total: '$113.00', uncertainFields: [] as string[], embeddedInstructions: false,
};

let cookie = '';
const ai = vi.fn<(request: Request) => Promise<Response>>();
const reply = (value: unknown, stop = 'end_turn') =>
  Response.json({ id: 'msg', type: 'message', role: 'assistant', model: 'm', stop_reason: stop, content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }], usage: { input_tokens: 1, output_tokens: 1 } });

async function api(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const binary = body instanceof Uint8Array;
  return SELF.fetch(`${ORIGIN}/api${path}`, {
    method,
    headers: { Origin: ORIGIN, Cookie: cookie, ...headers },
    body: body === undefined ? undefined : binary ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body),
  });
}
const pdf = (marker: string) => new TextEncoder().encode(`%PDF-1.4\n${marker}\n%%EOF\n`);
const invoice = async (r: Response) => ((await r.json()) as { invoice: InvoiceRecord }).invoice;
const errorOf = async (r: Response) => ((await r.json()) as { error: string }).error;
const upload = async (bytes: Uint8Array, name = 'a.pdf') => invoice(await api('POST', `/invoices?name=${encodeURIComponent(name)}`, bytes));
async function processed(marker: string, patch: object = {}) {
  ai.mockImplementationOnce(async () => reply({ ...raw, invoiceNumber: marker, ...patch }));
  return invoice(await api('POST', `/invoices/${(await upload(pdf(marker))).id}/extract`));
}
const detail = async (id: string) => (await (await api('GET', `/invoices/${id}`)).json()) as { invoice: InvoiceRecord; events: AuditEvent[] };

/** Split on statement ends while keeping trigger bodies whole. */
const statements = (sql: string) =>
  sql.replace(/--.*$/gm, '').split(/;\s*\n/).reduce<string[]>((out, part) => {
    const last = out[out.length - 1];
    if (last && /\bBEGIN\b/.test(last) && !/\bEND$/.test(last.trim())) out[out.length - 1] = `${last};\n${part}`;
    else out.push(part);
    return out;
  }, []).map((s) => s.trim().replace(/;$/, '')).filter(Boolean);

beforeAll(async () => {
  for (const s of statements(bindings.MIGRATION)) await bindings.DB.prepare(s).run();
});
beforeEach(async () => {
  await bindings.DB.batch(['document_chunks', 'invoices', 'audit_events', 'deletions', 'ai_usage'].map((t) => bindings.DB.prepare(`DELETE FROM ${t}`)));
  cookie = `__Host-ii_session=${await createSession(bindings.OWNER_ACCESS_KEY)}`;
  ai.mockReset();
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const request = new Request(input as Request, init);
    if (new URL(request.url).host !== 'ai.test') throw new Error(`Unexpected request to ${request.url}`);
    return ai(request);
  });
});
afterEach(() => vi.restoreAllMocks());

describe('access control', () => {
  it('refuses every private route without a session', async () => {
    cookie = '';
    const id = crypto.randomUUID();
    for (const [m, p] of [['GET', '/invoices'], ['POST', '/invoices'], ['GET', '/metrics'], ['GET', '/history'], ['GET', `/invoices/${id}`], ['GET', `/invoices/${id}/document`], ['POST', `/invoices/${id}/extract`], ['PUT', `/invoices/${id}`], ['POST', `/invoices/${id}/decision`], ['DELETE', `/invoices/${id}`], ['GET', '/export/invoices.csv'], ['GET', '/anything']] as const) {
      expect((await api(m, p, m === 'GET' || m === 'DELETE' ? undefined : {})).status, `${m} ${p}`).toBe(401);
    }
    expect(ai).not.toHaveBeenCalled();
  });
  it('signs in with the access key only, using a hardened cookie', async () => {
    cookie = '';
    expect((await api('POST', '/session', { accessKey: 'wrong' })).status).toBe(401);
    const ok = await api('POST', '/session', { accessKey: bindings.OWNER_ACCESS_KEY });
    expect(ok.status).toBe(200);
    const set = ok.headers.get('Set-Cookie')!;
    for (const flag of ['HttpOnly', 'Secure', 'SameSite=Strict', '__Host-']) expect(set).toContain(flag);
    cookie = set.split(';')[0]!;
    expect((await api('GET', '/invoices')).status).toBe(200);
  });
  it('rejects forged, altered and expired sessions', async () => {
    const key = bindings.OWNER_ACCESS_KEY;
    const token = await createSession(key);
    expect(await verifySession(token, key)).toBe(true);
    expect(await verifySession(token.replace(/^\d/, '9'), key)).toBe(false);
    expect(await verifySession(token, `${key}x`)).toBe(false);
    expect(await verifySession(token, key, Date.now() + 9 * 3_600_000)).toBe(false);
    expect(await verifySession(undefined, key)).toBe(false);
  });
  it('rejects cross-origin writes', async () => {
    expect((await api('POST', '/invoices', pdf('x'), { Origin: 'https://evil.test' })).status).toBe(403);
    expect((await SELF.fetch(`${ORIGIN}/api/session`, { method: 'POST', body: '{}' })).status).toBe(403);
  });
  it('tells anonymous visitors nothing about the configuration', async () => {
    cookie = '';
    expect(await (await api('GET', '/session')).json()).toEqual({ available: true, authenticated: false, provider: null, retentionDays: null });
  });
  it('stays closed without a database or a strong key', async () => {
    const ctx = {} as ExecutionContext;
    const request = () => new Request(`${ORIGIN}/api/invoices`, { headers: { Cookie: cookie } });
    expect((await worker.fetch(request(), { ...bindings, DB: undefined }, ctx)).status).toBe(503);
    expect((await worker.fetch(request(), { ...bindings, OWNER_ACCESS_KEY: 'short' }, ctx)).status).toBe(503);
    expect((await worker.fetch(request(), { ...bindings, OWNER_ACCESS_KEY: undefined }, ctx)).status).toBe(503);
  });
  it('returns 429 when a rate limiter refuses', async () => {
    const limiter = { limit: async () => ({ success: false }) } as RateLimit;
    const login = new Request(`${ORIGIN}/api/session`, { method: 'POST', headers: { Origin: ORIGIN }, body: '{}' });
    expect((await worker.fetch(login, { ...bindings, LOGIN_LIMIT: limiter }, {} as ExecutionContext)).status).toBe(429);
    const extract = new Request(`${ORIGIN}/api/invoices/${crypto.randomUUID()}/extract`, { method: 'POST', headers: { Origin: ORIGIN, Cookie: cookie } });
    expect((await worker.fetch(extract, { ...bindings, EXTRACT_LIMIT: limiter }, {} as ExecutionContext)).status).toBe(429);
  });
});

describe('uploads', () => {
  it.each([
    ['HTML named as PDF', new TextEncoder().encode('<script>alert(1)</script>'), 415],
    ['an empty file', new Uint8Array(), 400],
    ['a truncated PDF', new TextEncoder().encode('%PDF-1.4'), 400],
    ['an oversized file', new Uint8Array(4 * 1024 * 1024 + 1), 413],
  ])('refuses %s', async (_, bytes, status) => {
    expect((await api('POST', '/invoices?name=a.pdf', bytes)).status).toBe(status);
    expect(((await (await api('GET', '/invoices')).json()) as { invoices: [] }).invoices).toEqual([]);
  });
  it('returns a large document intact, as a sandboxed attachment', async () => {
    const bytes = new Uint8Array(2_000_003).map((_, i) => i * 31);
    bytes.set(pdf('big').subarray(0, 8));
    bytes.set(new TextEncoder().encode('%%EOF'), bytes.length - 5);
    const record = await upload(bytes, '../évil "name".pdf');
    const response = await api('GET', `/invoices/${record.id}/document`);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
    expect(response.headers.get('Content-Disposition')).toBe("attachment; filename*=UTF-8''%C3%A9vil%20name.pdf");
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('Content-Security-Policy')).toContain('sandbox');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });
});

describe('upload to export', () => {
  it('runs the complete workflow and records it', async () => {
    const wrong = await processed('INV-7', { total: '$131.00' });
    expect(wrong).toMatchObject({ status: 'needs_review', source: 'anthropic:claude-opus-5-6' });
    expect(wrong.checks.find((c) => c.id === 'total')!.status).toBe('failed');
    expect(await (await api('GET', '/export/invoices.csv')).text()).not.toContain('INV-7');

    const decision = (r: InvoiceRecord, d: string, reason = '') => api('POST', `/invoices/${r.id}/decision`, { revision: r.revision, decision: d, reason });
    expect((await decision(wrong, 'approve')).status).toBe(422);

    const data: InvoiceData = { ...wrong.current!, total: '113.00' };
    const fixed = await invoice(await api('PUT', `/invoices/${wrong.id}`, { revision: wrong.revision, data, confirmed: [] }));
    expect(fixed.checks.every((c) => c.status === 'passed')).toBe(true);
    const approved = await invoice(await decision(fixed, 'approve'));
    expect(approved.status).toBe('approved');

    const csv = await (await api('GET', '/export/invoices.csv')).text();
    expect(csv).toContain('INV-7');
    expect(csv).toContain('113.00');
    expect(await (await api('GET', '/export/line-items.csv')).text()).toContain('Paper,2,50.00,100.00,CAD');

    const { events, invoice: stored } = await detail(wrong.id);
    expect(events.map((e) => e.type)).toEqual(['approved', 'revalidated', 'corrected', 'extracted', 'uploaded']);
    expect(events.find((e) => e.type === 'corrected')!.changes).toEqual([{ field: 'total', from: '131.00', to: '113.00' }]);
    expect(stored.original!.total).toBe('131.00');
    expect(await (await api('GET', '/metrics')).json()).toMatchObject({ processed: 1, approved: 1, needsReview: 0, duplicates: 0, validationFailures: 0 });
  });
  it('rejects with a reason, keeps it out of the export, and can reopen', async () => {
    const r = await processed('INV-8');
    const decide = (rec: InvoiceRecord, decision: string, reason: string) => api('POST', `/invoices/${r.id}/decision`, { revision: rec.revision, decision, reason });
    expect((await decide(r, 'reject', '')).status).toBe(422);
    const rejected = await invoice(await decide(r, 'reject', 'Not our order'));
    expect(rejected.status).toBe('rejected');
    expect(await (await api('GET', '/export/invoices.csv')).text()).not.toContain('INV-8');
    expect((await api('PUT', `/invoices/${r.id}`, { revision: rejected.revision, data: r.current, confirmed: [] })).status).toBe(422);
    expect((await invoice(await decide(rejected, 'reopen', 'Was ours'))).status).toBe('needs_review');
  });
  it('refuses a stale edit instead of overwriting', async () => {
    const r = await processed('INV-9');
    const put = () => api('PUT', `/invoices/${r.id}`, { revision: r.revision, data: { ...r.current, poNumber: crypto.randomUUID() }, confirmed: [] });
    const results = await Promise.all([put(), put()]);
    expect(results.map((x) => x.status).sort()).toEqual([200, 409]);
    expect((await detail(r.id)).events.filter((e) => e.type === 'corrected')).toHaveLength(1);
  });
  it('rejects malformed corrections', async () => {
    const r = await processed('INV-10');
    for (const body of [{}, { revision: r.revision, data: { ...r.current, total: 5 }, confirmed: [] }, { revision: r.revision, data: { ...r.current, vendorName: 'x'.repeat(201) }, confirmed: [] }]) {
      expect((await api('PUT', `/invoices/${r.id}`, body)).status).toBe(400);
    }
    expect((await api('GET', "/invoices/1'%20OR%201=1")).status).toBe(404);
  });
});

describe('duplicates', () => {
  it('separates exact from potential and requires a reason to approve either', async () => {
    const first = await processed('INV-20');
    const again = await upload(pdf('INV-20'), 'copy.pdf');
    ai.mockImplementationOnce(async () => reply({ ...raw, invoiceNumber: 'INV-20' }));
    const exact = await invoice(await api('POST', `/invoices/${again.id}/extract`));
    expect(exact.duplicates).toMatchObject([{ kind: 'exact', invoiceId: first.id }]);
    const potential = await processed('0020', { vendorName: 'MAPLE RIDGE' });
    expect(potential.duplicates.map((d) => d.kind)).toEqual(['potential', 'potential']);
    expect((await api('POST', `/invoices/${exact.id}/decision`, { revision: exact.revision, decision: 'approve', reason: '' })).status).toBe(422);
    expect(await (await api('GET', '/metrics')).json()).toMatchObject({ processed: 3, duplicates: 2, needsReview: 3 });
  });
});

describe('AI provider', () => {
  it('sends the document as data, with structured output and the untrusted-content rule', async () => {
    let sent = '';
    ai.mockImplementationOnce(async (request) => {
      sent = await request.text();
      return reply(raw);
    });
    await api('POST', `/invoices/${(await upload(pdf('INV-30'))).id}/extract`);
    const body = JSON.parse(sent) as { system: string; model: string; messages: { content: { type: string }[] }[]; output_config: { format: { type: string } }; tools?: unknown };
    expect(body.messages[0]!.content.map((c) => c.type)).toEqual(['document', 'text']);
    expect(body.output_config.format.type).toBe('json_schema');
    expect(body.system).toContain('untrusted data');
    expect(body.tools).toBeUndefined();
  });
  it('flags embedded instructions and still needs a person', async () => {
    const r = await processed('INV-31', { embeddedInstructions: true, vendorName: '=cmd()' });
    expect(r.status).toBe('needs_review');
    expect(r.checks.find((c) => c.id === 'document')!.status).toBe('warning');
  });
  it.each([
    ['server errors', () => Promise.resolve(Response.json({}, { status: 500 })), 'unavailable'],
    ['bad credentials', () => Promise.resolve(Response.json({}, { status: 401 })), 'credentials'],
    ['rate limiting', () => Promise.resolve(Response.json({}, { status: 429, headers: { 'retry-after': '0' } })), 'rate limiting'],
    ['malformed JSON', () => Promise.resolve(reply('{"vendorName":')), 'schema'],
    ['a wrong shape', () => Promise.resolve(reply({ approved: true })), 'schema'],
    ['truncated output', () => Promise.resolve(reply(raw, 'max_tokens')), 'incomplete'],
    ['a refusal', () => Promise.resolve(reply('', 'refusal')), 'declined'],
    ['a network failure', () => Promise.reject(new TypeError('network')), 'unavailable'],
  ])('survives %s', async (_, behaviour, message) => {
    ai.mockImplementation(behaviour);
    const { id } = await upload(pdf('fail'));
    const failed = await invoice(await api('POST', `/invoices/${id}/extract`));
    expect(failed.status).toBe('extraction_failed');
    expect(failed.failureReason).toContain(message);
    expect(failed.current).toBeNull();
    expect((await detail(id)).events[0]!.type).toBe('extraction_failed');
  });
  it('times out, then succeeds on retry', async () => {
    ai.mockImplementation((request) => new Promise((_, reject) => request.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))));
    const { id } = await upload(pdf('slow'));
    const failed = await invoice(await api('POST', `/invoices/${id}/extract`));
    expect(failed.failureReason).toContain('in time');
    ai.mockReset().mockImplementationOnce(async () => reply(raw));
    expect((await invoice(await api('POST', `/invoices/${id}/extract`))).status).toBe('needs_review');
  });
  it('never pays twice for concurrent requests or a finished invoice', async () => {
    const { id } = await upload(pdf('race'));
    ai.mockImplementation(async () => reply(raw));
    const results = await Promise.all([1, 2, 3].map(() => api('POST', `/invoices/${id}/extract`)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect((await api('POST', `/invoices/${id}/extract`)).status).toBe(422);
    expect(ai).toHaveBeenCalledTimes(1);
  });
  it('stops at the daily limit', async () => {
    await bindings.DB.prepare('INSERT INTO ai_usage (day, calls) VALUES (?, 1000)').bind(new Date().toISOString().slice(0, 10)).run();
    const { id } = await upload(pdf('limit'));
    expect((await invoice(await api('POST', `/invoices/${id}/extract`))).failureReason).toContain('daily limit');
    expect(ai).not.toHaveBeenCalled();
  });
  it('allows manual entry when no provider is configured', async () => {
    const { id } = await upload(pdf('manual'));
    const request = new Request(`${ORIGIN}/api/invoices/${id}/extract`, { method: 'POST', headers: { Origin: ORIGIN, Cookie: cookie } });
    const response = await worker.fetch(request, { ...bindings, AI_PROVIDER: undefined }, {} as ExecutionContext);
    const failed = await invoice(response);
    expect(failed.failureReason).toContain('manually');
    const { uncertainFields: _u, embeddedInstructions: _e, ...data } = raw;
    const saved = await invoice(await api('PUT', `/invoices/${id}`, { revision: failed.revision, data, confirmed: [] }));
    expect(saved).toMatchObject({ status: 'needs_review', source: 'manual entry' });
    expect(saved.current!.total).toBe('113.00');
  });
});

describe('Workers AI provider', () => {
  const answer = (value: unknown, extra: object = {}) => ({
    choices: [{ message: { content: typeof value === 'string' ? value : JSON.stringify(value) }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 2000, completion_tokens: 1000 },
    ...extra,
  });
  const USED = 46; // (2000 × 9,091 + 1000 × 27,273) / 1,000,000, rounded up
  const run = vi.fn<WorkersAiClient['run']>();
  const toMarkdown = vi.fn<WorkersAiClient['toMarkdown']>();
  const client: WorkersAiClient = { run, toMarkdown };
  const max = workersAiProvider(client, { timeoutMs: 1000 }).maxNeurons;
  const extract = (id: string, vars: Partial<Env> = {}) =>
    worker.fetch(
      new Request(`${ORIGIN}/api/invoices/${id}/extract`, { method: 'POST', headers: { Origin: ORIGIN, Cookie: cookie } }),
      { ...bindings, AI: client as unknown as Ai, AI_PROVIDER: 'workers-ai', AI_MODEL: '', ...vars },
      {} as ExecutionContext,
    );
  const spent = () => bindings.DB.prepare('SELECT neurons FROM ai_usage').first<number>('neurons');
  beforeEach(() => {
    run.mockReset().mockImplementation(async () => answer(raw));
    toMarkdown.mockReset().mockImplementation(async () => ({ format: 'markdown', data: 'INVOICE' }));
  });

  it('converts a PDF, requests schema-bound JSON and records the real usage', async () => {
    const done = await invoice(await extract((await upload(pdf('wai'))).id));
    expect(done).toMatchObject({ status: 'needs_review', source: 'workers-ai:@cf/google/gemma-4-26b-a4b-it' });
    expect(done.current!.total).toBe('113.00');
    expect(toMarkdown.mock.calls[0]![1]).toMatchObject({ conversionOptions: { pdf: { images: { convert: false } } } });
    expect(run.mock.calls[0]![1]).toMatchObject({ response_format: { type: 'json_schema' }, chat_template_kwargs: { enable_thinking: false } });
    expect(await spent()).toBe(USED);
    expect(ai).not.toHaveBeenCalled();
  });
  it('sends images to the vision model without converting them', async () => {
    await workersAiProvider(client, { timeoutMs: 1000 }).extract({ bytes: pdf('x'), type: 'image/png' });
    expect(toMarkdown).not.toHaveBeenCalled();
    expect(JSON.stringify(run.mock.calls[0]![1])).toContain('data:image/png;base64,');
  });
  it('refuses a call that could pass the Neuron budget, before making it', async () => {
    const { id } = await upload(pdf('budget'));
    const refused = await invoice(await extract(id, { DAILY_NEURON_LIMIT: String(max - 1) }));
    expect(refused.failureReason).toContain('daily limit');
    expect(toMarkdown).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    expect((await invoice(await extract(id, { DAILY_NEURON_LIMIT: String(max) }))).status).toBe('needs_review');
  });
  it('never lets simultaneous calls exceed the budget together', async () => {
    const ids = await Promise.all(['a', 'b', 'c', 'd'].map(async (m) => (await upload(pdf(`sim-${m}`))).id));
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    run.mockImplementation(async () => { await gate; return answer(raw); });
    const all = Promise.all(ids.map(async (id) => invoice(await extract(id, { DAILY_NEURON_LIMIT: String(max * 2) }))));
    await vi.waitFor(async () => expect(await bindings.DB.prepare("SELECT COUNT(*) AS n FROM invoices WHERE status = 'extraction_failed'").first('n')).toBe(2));
    release();
    expect((await all).filter((r) => r.status === 'needs_review')).toHaveLength(2);
    expect(run).toHaveBeenCalledTimes(2);
  });
  it('caps the budget at the free allowance whatever is configured', async () => {
    await bindings.DB.prepare('INSERT INTO ai_usage (day, calls, neurons) VALUES (?, 1, ?)').bind(new Date().toISOString().slice(0, 10), 10_000 - max + 1).run();
    expect((await invoice(await extract((await upload(pdf('cap'))).id, { DAILY_NEURON_LIMIT: '9999999' }))).status).toBe('extraction_failed');
    expect(run).not.toHaveBeenCalled();
  });
  it.each(['DAILY_NEURON_LIMIT', 'DAILY_EXTRACTION_LIMIT'] as const)('fails closed when %s is unreadable', async (name) => {
    expect((await invoice(await extract((await upload(pdf('nan'))).id, { [name]: 'lots' }))).status).toBe('extraction_failed');
    expect(run).not.toHaveBeenCalled();
  });
  it.each<[string, () => void, Partial<Env>, string, () => number]>([
    ['a model without a known price', () => {}, { AI_MODEL: '@cf/zai-org/glm-5.3' }, 'approved list', () => 0],
    ['an unreadable PDF', () => toMarkdown.mockImplementation(async () => ({ format: 'error' })), {}, 'No text', () => 0],
    ['a scanned PDF without text', () => toMarkdown.mockImplementation(async () => ({ format: 'markdown', data: '# invoice.pdf\n## Contents\n### Page 1\n\n\n' })), {}, 'If it is a scan', () => 0],
    ['an oversized PDF', () => toMarkdown.mockImplementation(async () => ({ format: 'markdown', data: 'x'.repeat(40_001) })), {}, 'too much text', () => 0],
    ['output outside the schema', () => run.mockImplementation(async () => answer('{"approved":true}')), {}, 'schema', () => USED],
    ['an empty reply', () => run.mockImplementation(async () => ({})), {}, 'schema', () => max],
    ['truncated output', () => run.mockImplementation(async () => answer('{', { choices: [{ message: { content: '{' }, finish_reason: 'length' }] })), {}, 'incomplete', () => USED],
    ['the free allowance running out', () => run.mockImplementation(async () => { throw new Error('4006: you have used up your daily free allocation of 10,000 neurons'); }), {}, '00:00 UTC', () => 0],
    ['an outage', () => run.mockImplementation(async () => { throw new Error('secret detail'); }), {}, 'unavailable', () => max],
    ['a timeout', () => run.mockImplementation(() => new Promise(() => {})), {}, 'in time', () => max],
  ])('handles %s and accounts for its usage', async (_, arrange, vars, message, neurons) => {
    arrange();
    const failed = await invoice(await extract((await upload(pdf('bad'))).id, vars));
    expect(failed.status).toBe('extraction_failed');
    expect(failed.failureReason).toContain(message);
    expect(failed.failureReason).not.toContain('secret');
    expect(await spent()).toBe(neurons());
    expect(ai, 'must never fall back to the paid provider').not.toHaveBeenCalled();
  });
});

describe('retention and deletion', () => {
  it('keeps history immutable while the invoice exists', async () => {
    const r = await processed('INV-40');
    await expect(bindings.DB.prepare("UPDATE audit_events SET summary = 'x' WHERE invoice_id = ?").bind(r.id).run()).rejects.toThrow('immutable');
    await expect(bindings.DB.prepare('DELETE FROM audit_events WHERE invoice_id = ?').bind(r.id).run()).rejects.toThrow('immutable');
  });
  it('deletes the invoice, document and history, leaving only proof of deletion', async () => {
    const r = await processed('INV-41');
    expect((await api('DELETE', `/invoices/${r.id}`)).status).toBe(200);
    expect((await api('GET', `/invoices/${r.id}`)).status).toBe(404);
    for (const table of ['document_chunks', 'audit_events']) {
      expect(await bindings.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE invoice_id = ?`).bind(r.id).first('n')).toBe(0);
    }
    expect(await bindings.DB.prepare('SELECT * FROM deletions').first()).toMatchObject({ invoice_id: r.id, sha256: r.sha256 });
  });
  it('purges documents after the retention period but keeps the record', async () => {
    const r = await processed('INV-42');
    await bindings.DB.prepare("UPDATE invoices SET created_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").bind(r.id).run();
    await worker.scheduled({} as ScheduledController, bindings);
    expect((await api('GET', `/invoices/${r.id}/document`)).status).toBe(404);
    const after = await detail(r.id);
    expect(after.invoice).toMatchObject({ documentAvailable: false, status: 'needs_review' });
    expect(after.events[0]!.type).toBe('document_purged');
  });
});

it('hides internal errors', async () => {
  const broken = { ...bindings, DB: { prepare: () => { throw new Error('secret detail'); } } as unknown as D1Database };
  const response = await worker.fetch(new Request(`${ORIGIN}/api/invoices`, { headers: { Cookie: cookie } }), broken, {} as ExecutionContext);
  expect(response.status).toBe(500);
  expect(await errorOf(response)).not.toContain('secret');
});
