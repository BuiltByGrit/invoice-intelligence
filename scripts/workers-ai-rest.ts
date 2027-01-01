import type { WorkersAiClient } from '../worker/providers/workers-ai';

/** The Workers AI binding's calls over Cloudflare's REST API, so the benchmark runs the application's own provider code. */
export function workersAiRest(accountId: string, token: string): WorkersAiClient {
  const post = async (path: string, init: RequestInit): Promise<unknown> => {
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/${path}`, {
      ...init,
      method: 'POST',
      headers: { ...init.headers, Authorization: `Bearer ${token}` },
    });
    const body = (await response.json().catch(() => null)) as { success?: boolean; result?: unknown; errors?: { code: number; message: string }[] } | null;
    if (!response.ok || !body?.success) {
      const reason = body?.errors?.map((e) => `${e.code}: ${e.message}`).join('; ') || `HTTP ${response.status}`;
      console.error(`Workers AI refused ${path}: ${reason}`);
      throw new Error(reason);
    }
    return body.result;
  };
  return {
    run: (model, input, options) =>
      post(`run/${model}`, { body: JSON.stringify(input), headers: { 'Content-Type': 'application/json' }, signal: options?.signal }),
    async toMarkdown(file, options) {
      const form = new FormData();
      form.append('files', file.blob, file.name);
      const { conversionOptions } = (options ?? {}) as { conversionOptions?: object };
      if (conversionOptions) form.append('conversionOptions', JSON.stringify(conversionOptions));
      const result = (await post('tomarkdown', { body: form })) as { format: string; data?: string }[];
      return result[0] ?? { format: 'error' };
    },
  };
}
