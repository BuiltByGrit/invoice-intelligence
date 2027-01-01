import type { AcceptedType } from '../../shared/files';
import type { Extraction } from '../../shared/types';

export interface SourceDocument {
  bytes: Uint8Array;
  type: AcceptedType;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  /** Cloudflare's billing unit. Zero for other providers. */
  neurons: number;
}

export interface ExtractionProvider {
  /** Recorded in the audit trail, e.g. "workers-ai:@cf/google/gemma-4-26b-a4b-it". */
  readonly id: string;
  /** The most Neurons one call can use. Reserved against the daily budget before the call is made. */
  readonly maxNeurons: number;
  extract(document: SourceDocument): Promise<{ extraction: Extraction; usage: Usage }>;
}

/** The message is shown to the owner, so it never carries provider response bodies or credentials. */
export class ProviderError extends Error {
  constructor(
    readonly kind: 'config' | 'timeout' | 'rate_limited' | 'unavailable' | 'invalid_output' | 'refused',
    message: string,
    /** Neurons the failed call used. Undefined when unknown, in which case the full reservation stands. */
    readonly neurons?: number,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}
