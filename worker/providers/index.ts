import type { Env } from '../env';
import { anthropicProvider } from './anthropic';
import type { ExtractionProvider } from './types';
import { workersAiProvider } from './workers-ai';

/** Null when no provider is configured. Invoices can then still be entered manually. */
export function selectProvider(env: Env): ExtractionProvider | null {
  const timeoutMs = Math.min(Math.max(Number(env.AI_TIMEOUT_MS) || 60_000, 100), 120_000);
  switch (env.AI_PROVIDER) {
    case 'anthropic':
      return env.ANTHROPIC_API_KEY
        ? anthropicProvider({ apiKey: env.ANTHROPIC_API_KEY, model: env.AI_MODEL, baseURL: env.ANTHROPIC_BASE_URL, timeoutMs })
        : null;
    case 'workers-ai':
      return env.AI ? workersAiProvider(env.AI, { model: env.AI_MODEL, timeoutMs }) : null;
    default:
      return null;
  }
}
