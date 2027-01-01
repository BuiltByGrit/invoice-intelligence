export interface Env {
  /** Absent in the demo-only deployment, where the private workspace is switched off. */
  DB?: D1Database;
  AI?: Ai;
  LOGIN_LIMIT?: RateLimit;
  API_LIMIT?: RateLimit;
  EXTRACT_LIMIT?: RateLimit;
  OWNER_ACCESS_KEY?: string;
  AI_PROVIDER?: string;
  AI_MODEL?: string;
  ANTHROPIC_API_KEY?: string;
  ANTHROPIC_BASE_URL?: string;
  AI_TIMEOUT_MS?: string;
  DAILY_EXTRACTION_LIMIT?: string;
  DAILY_NEURON_LIMIT?: string;
  DOCUMENT_RETENTION_DAYS?: string;
}
