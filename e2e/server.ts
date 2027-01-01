/** Test harness: the built app in wrangler's local runtime, plus an HTTP stand-in for the AI provider. */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import hashes from '../samples/hashes.json';
import { SAMPLES } from '../samples/definitions';

export const E2E_ACCESS_KEY = 'e2e-access-key-for-local-tests-only';
const port = Number(process.argv[2] ?? 8799);
const aiPort = port + 1;

createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    const body = JSON.parse(Buffer.concat(chunks).toString()) as { messages: { content: { source?: { data: string } }[] }[] };
    const bytes = Buffer.from(body.messages[0]!.content[0]!.source!.data, 'base64');
    const hash = createHash('sha256').update(bytes).digest('hex');
    const sample = SAMPLES.find((s) => (hashes as Record<string, string>)[s.id] === hash);
    res.setHeader('content-type', 'application/json');
    if (!sample) {
      res.statusCode = 500;
      res.end('{}');
      return;
    }
    const { data, ...rest } = sample.truth;
    res.end(JSON.stringify({ id: 'msg_e2e', type: 'message', role: 'assistant', model: 'stand-in', stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: JSON.stringify({ ...data, ...rest }) }] }));
  });
}).listen(aiPort);

const state = mkdtempSync(join(tmpdir(), 'invoice-e2e-'));
execFileSync('npx', ['wrangler', 'd1', 'migrations', 'apply', 'invoice-intelligence', '--local', '--persist-to', state], { stdio: 'ignore', env: { ...process.env, CI: '1' } });
const vars = { AI_PROVIDER: 'anthropic', AI_MODEL: 'stand-in', OWNER_ACCESS_KEY: E2E_ACCESS_KEY, ANTHROPIC_API_KEY: 'stand-in', ANTHROPIC_BASE_URL: `http://localhost:${aiPort}`, AI_TIMEOUT_MS: '5000' };
const child = spawn(
  'npx',
  ['wrangler', 'dev', '--local', '--port', String(port), '--persist-to', state, '--host', `localhost:${port}`, '--show-interactive-dev-session=false', ...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`])],
  { stdio: 'ignore', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } },
);
const stop = () => {
  child.kill();
  rmSync(state, { recursive: true, force: true });
  process.exit();
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
child.on('exit', stop);
