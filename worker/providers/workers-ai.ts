import { z } from 'zod';
import { extractionSchema, normalizeExtraction } from '../../shared/schema';
import { bytesToBase64 } from '../base64';
import { SYSTEM_PROMPT, USER_PROMPT } from './prompt';
import { ProviderError, type ExtractionProvider, type Usage } from './types';

export const DEFAULT_WORKERS_AI_MODEL = '@cf/google/gemma-4-26b-a4b-it';

/**
 * The only models that may run, with their price in Neurons per million tokens. A model missing here has no
 * known cost, so it is refused. Before adding one, check that its page does not say "Paid access required".
 * https://developers.cloudflare.com/workers-ai/platform/pricing/ (read 2026-12-31)
 */
const NEURONS_PER_MILLION: Record<string, { input: number; output: number }> = {
  '@cf/google/gemma-4-26b-a4b-it': { input: 9_091, output: 27_273 },
};
/** A token covers at least one byte, so limiting bytes also limits tokens. */
const MAX_DOCUMENT_BYTES = 40_000;
const MAX_INPUT_TOKENS = 50_000;
const MAX_OUTPUT_TOKENS = 6_000;

/** The parts of the AI binding used here. The benchmark supplies the same calls over REST. */
export interface WorkersAiClient {
  run(model: string, input: object, options?: { signal?: AbortSignal }): Promise<unknown>;
  toMarkdown(file: { name: string; blob: Blob }, options?: object): Promise<{ format: string; data?: string }>;
}

interface ChatOutput {
  choices?: { message?: { content?: string | null }; finish_reason?: string }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; neurons?: number };
}

const SCHEMA = z.toJSONSchema(extractionSchema);
const SYSTEM = `${SYSTEM_PROMPT}\n\nReply with one JSON object and nothing else. It must match this JSON Schema:\n${JSON.stringify(SCHEMA)}`;

/** Runs on the Cloudflare account's Workers AI allowance. PDFs are converted to text first; images use the model's vision. */
export function workersAiProvider(ai: WorkersAiClient, options: { model?: string; timeoutMs: number }): ExtractionProvider {
  const model = options.model || DEFAULT_WORKERS_AI_MODEL;
  const price = NEURONS_PER_MILLION[model];
  const neurons = (input: number, output: number) => (price ? (input * price.input + output * price.output) / 1e6 : 0);
  const maxNeurons = Math.ceil(neurons(MAX_INPUT_TOKENS, MAX_OUTPUT_TOKENS));

  async function userContent(bytes: Uint8Array, type: string) {
    if (type !== 'application/pdf') {
      return [
        { type: 'image_url', image_url: { url: `data:${type};base64,${bytesToBase64(bytes)}` } },
        { type: 'text', text: USER_PROMPT },
      ];
    }
    // Images inside the PDF are skipped: describing them would run further models outside this budget.
    const converted = await ai.toMarkdown(
      { name: 'invoice.pdf', blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type }) },
      { conversionOptions: { pdf: { metadata: false, images: { convert: false } } } },
    );
    const text = converted.format === 'error' ? '' : (converted.data ?? '').trim();
    // The converter adds its own headings, so a scanned page with no text still returns something.
    if (!text.replace(/^#+ .*$/gm, '').trim()) throw new ProviderError('invalid_output', 'No text could be read from this PDF. If it is a scan, upload it as a PNG or JPG instead.', 0);
    if (new TextEncoder().encode(text).length > MAX_DOCUMENT_BYTES) {
      throw new ProviderError('invalid_output', 'This PDF contains too much text to process within the usage limit. Enter the details manually.', 0);
    }
    return `<document>\n${text}\n</document>\n\n${USER_PROMPT}`;
  }

  return {
    id: `workers-ai:${model}`,
    maxNeurons,
    async extract({ bytes, type }) {
      if (!price) throw new ProviderError('config', 'The configured Workers AI model is not on the approved list.', 0);
      const controller = new AbortController();
      let started = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new ProviderError('timeout', 'The AI provider did not respond in time.', started ? undefined : 0));
          controller.abort();
        }, options.timeoutMs);
      });
      const call = async () => {
        const content = await userContent(bytes, type);
        // Never start a paid step after the caller has been told that the attempt timed out.
        controller.signal.throwIfAborted();
        started = true;
        return ai.run(
          model,
          {
            messages: [
              { role: 'system', content: SYSTEM },
              { role: 'user', content },
            ],
            max_completion_tokens: MAX_OUTPUT_TOKENS,
            temperature: 0,
            chat_template_kwargs: { enable_thinking: false },
            response_format: { type: 'json_schema', json_schema: { name: 'invoice', schema: SCHEMA, strict: true } },
          },
          { signal: controller.signal },
        );
      };
      let output: ChatOutput;
      try {
        output = (await Promise.race([call(), timeout])) as ChatOutput;
      } catch (error) {
        throw translate(error, started);
      } finally {
        clearTimeout(timer);
      }

      const input = output.usage?.prompt_tokens;
      const generated = output.usage?.completion_tokens;
      const usage: Usage = { inputTokens: input ?? 0, outputTokens: generated ?? 0, neurons: output.usage?.neurons ?? (input != null && generated != null ? neurons(input, generated) : maxNeurons) };
      const choice = output.choices?.[0];
      if (choice?.finish_reason === 'length') {
        throw new ProviderError('invalid_output', 'The AI provider returned an incomplete result.', usage.neurons);
      }
      try {
        const text = choice!.message!.content!;
        const json: unknown = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
        return { extraction: normalizeExtraction(extractionSchema.parse(json)), usage };
      } catch {
        throw new ProviderError('invalid_output', 'The AI provider returned a result that does not match the invoice schema.', usage.neurons);
      }
    },
  };
}

function translate(error: unknown, started: boolean): ProviderError {
  if (error instanceof ProviderError) return error;
  const message = error instanceof Error ? error.message : '';
  if (/daily free allocation/i.test(message)) {
    return new ProviderError('rate_limited', "Cloudflare's free daily AI allowance is used up. It resets at 00:00 UTC. Enter the details manually or try again then.", 0);
  }
  return new ProviderError('unavailable', 'The AI provider is unavailable.', started ? undefined : 0);
}
