import { extractionSchema, normalizeExtraction } from '../../shared/schema';
import { z } from 'zod';
import { bytesToBase64 } from '../base64';
import { SYSTEM_PROMPT, USER_PROMPT } from './prompt';
import { ProviderError, type ExtractionProvider } from './types';

export const DEFAULT_WORKERS_AI_MODEL = '@cf/mistralai/mistral-small-3.1-24b-instruct';

/**
 * Keyless alternative that runs on the Cloudflare account's Workers AI allocation.
 * PDFs are converted to text first; images go to the vision model directly.
 */
export function workersAiProvider(ai: Ai, options: { model?: string; timeoutMs: number }): ExtractionProvider {
  const model = options.model || DEFAULT_WORKERS_AI_MODEL;
  const system = `${SYSTEM_PROMPT}\n\nReply with one JSON object and nothing else. It must match this JSON Schema:\n${JSON.stringify(z.toJSONSchema(extractionSchema))}`;
  const run = async (bytes: Uint8Array, type: string) => {
    let content: unknown;
    if (type === 'application/pdf') {
      const converted = await ai.toMarkdown({
        name: 'invoice.pdf',
        blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type }),
      });
      if (converted.format === 'error' || !converted.data.trim()) {
        throw new ProviderError('invalid_output', 'No text could be read from this PDF. Upload it as an image instead.');
      }
      content = `<document>\n${converted.data}\n</document>\n\n${USER_PROMPT}`;
    } else {
      content = [
        { type: 'image_url', image_url: { url: `data:${type};base64,${bytesToBase64(bytes)}` } },
        { type: 'text', text: USER_PROMPT },
      ];
    }
    const output = (await ai.run(model as keyof AiModels, {
      messages: [
        { role: 'system', content: system },
        { role: 'user', content },
      ],
      max_tokens: 8000,
    } as never)) as { response?: unknown };
    return output.response;
  };
  return {
    id: `workers-ai:${model}`,
    async extract({ bytes, type }) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ProviderError('timeout', 'The AI provider did not respond in time.')), options.timeoutMs);
      });
      let response: unknown;
      try {
        response = await Promise.race([run(bytes, type), timeout]);
      } catch (error) {
        throw error instanceof ProviderError ? error : new ProviderError('unavailable', 'The AI provider is unavailable.');
      } finally {
        clearTimeout(timer);
      }
      try {
        const value = typeof response === 'string' ? JSON.parse(response.slice(response.indexOf('{'), response.lastIndexOf('}') + 1)) : response;
        return normalizeExtraction(extractionSchema.parse(value));
      } catch {
        throw new ProviderError('invalid_output', 'The AI provider returned a result that does not match the invoice schema.');
      }
    },
  };
}
