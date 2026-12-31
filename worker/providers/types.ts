import type { AcceptedType } from '../../shared/files';
import type { Extraction } from '../../shared/types';

export interface SourceDocument {
  bytes: Uint8Array;
  type: AcceptedType;
}

export interface ExtractionProvider {
  /** Recorded in the audit trail, e.g. "anthropic:claude-opus-5-6". */
  readonly id: string;
  extract(document: SourceDocument): Promise<Extraction>;
}

/** The message is shown to the owner, so it never carries provider response bodies or credentials. */
export class ProviderError extends Error {
  constructor(
    readonly kind: 'config' | 'timeout' | 'rate_limited' | 'unavailable' | 'invalid_output' | 'refused',
    message: string,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}
