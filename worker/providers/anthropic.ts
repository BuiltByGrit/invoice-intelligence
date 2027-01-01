import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { bytesToBase64 } from '../base64';
import { extractionSchema, normalizeExtraction } from '../../shared/schema';
import { SYSTEM_PROMPT, USER_PROMPT } from './prompt';
import { ProviderError, type ExtractionProvider } from './types';

export const DEFAULT_ANTHROPIC_MODEL = 'claude-opus-5-6';

export function anthropicProvider(options: {
  apiKey: string;
  model?: string;
  baseURL?: string;
  timeoutMs: number;
}): ExtractionProvider {
  const model = options.model || DEFAULT_ANTHROPIC_MODEL;
  const client = new Anthropic({
    apiKey: options.apiKey,
    baseURL: options.baseURL || 'https://api.anthropic.com',
    timeout: options.timeoutMs,
    maxRetries: 1,
  });
  return {
    id: `anthropic:${model}`,
    maxNeurons: 0,
    async extract({ bytes, type }) {
      const data = bytesToBase64(bytes);
      const document: Anthropic.Beta.BetaContentBlockParam =
        type === 'application/pdf'
          ? { type: 'document', source: { type: 'base64', media_type: type, data } }
          : { type: 'image', source: { type: 'base64', media_type: type, data } };
      try {
        const response = await client.beta.messages.create({
          model,
          max_tokens: 16000,
          system: SYSTEM_PROMPT,
          messages: [{ role: 'user', content: [document, { type: 'text', text: USER_PROMPT }] }],
          output_config: { effort: 'medium', format: zodOutputFormat(extractionSchema) },
          // If a safety classifier declines a request, let the API retry it on its recommended model.
          ...(/opus|sonnet|fable/.test(model)
            ? { betas: ['server-side-fallback-2026-07-01' as const], fallbacks: 'default' as const }
            : {}),
        });
        if (response.stop_reason === 'refusal') {
          throw new ProviderError('refused', 'The AI provider declined to read this document. Enter the details manually.');
        }
        const text = response.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
        if (response.stop_reason !== 'end_turn') {
          throw new ProviderError('invalid_output', 'The AI provider returned an incomplete result.');
        }
        return {
          extraction: normalizeExtraction(extractionSchema.parse(JSON.parse(text))),
          usage: { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens, neurons: 0 },
        };
      } catch (error) {
        throw translate(error);
      }
    },
  };
}

function translate(error: unknown): ProviderError {
  if (error instanceof ProviderError) return error;
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return new ProviderError('timeout', 'The AI provider did not respond in time.');
  }
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return new ProviderError('config', 'The AI provider rejected the configured credentials.');
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new ProviderError('rate_limited', 'The AI provider is rate limiting requests. Try again shortly.');
  }
  if (error instanceof Anthropic.BadRequestError) {
    return new ProviderError('invalid_output', 'The AI provider could not process this document.');
  }
  if (error instanceof Anthropic.APIError) {
    return new ProviderError('unavailable', 'The AI provider is unavailable.');
  }
  // SyntaxError from JSON.parse or ZodError from the schema.
  return new ProviderError('invalid_output', 'The AI provider returned a result that does not match the invoice schema.');
}
