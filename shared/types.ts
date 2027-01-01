/**
 * Every amount, rate and quantity is held as a canonical decimal string ("1234.50").
 * Strings survive JSON, editing and auditing without floating-point drift; arithmetic
 * happens on scaled integers in money.ts.
 */
export interface LineItem {
  description: string | null;
  quantity: string | null;
  unitPrice: string | null;
  total: string | null;
}

export const TAX_TYPES = ['HST', 'GST', 'PST', 'QST', 'OTHER'] as const;
export type TaxType = (typeof TAX_TYPES)[number];

export interface TaxLine {
  type: TaxType;
  ratePercent: string | null;
  /** The taxable base, only when the invoice prints one for this tax. */
  taxableAmount: string | null;
  amount: string | null;
}

export interface InvoiceData {
  vendorName: string | null;
  vendorAddress: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  dueDate: string | null;
  currency: string | null;
  poNumber: string | null;
  lineItems: LineItem[];
  subtotal: string | null;
  /** Positive magnitude of the reduction. */
  discount: string | null;
  shipping: string | null;
  taxes: TaxLine[];
  /** Wording printed on the invoice that explains why no tax was charged. */
  taxNote: string | null;
  total: string | null;
  /** Every ISO currency code the document explicitly names. */
  currencyMentions: string[];
}

export interface Extraction {
  data: InvoiceData;
  /** Field paths the extractor could not read with confidence, e.g. "total" or "lineItems.0.quantity". */
  uncertainFields: string[];
  /** True when the document contains text addressed to an automated reader. */
  embeddedInstructions: boolean;
}

export type CheckStatus = 'passed' | 'warning' | 'failed';

export interface CheckResult {
  id: string;
  label: string;
  status: CheckStatus;
  explanation: string;
  fields: string[];
}

export interface DuplicateMatch {
  invoiceId: string;
  kind: 'exact' | 'potential';
  reasons: string[];
  fileName: string;
  vendorName: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  total: string | null;
  currency: string | null;
  status: InvoiceStatus;
}

export type InvoiceStatus =
  | 'uploaded'
  | 'extracting'
  | 'extraction_failed'
  | 'needs_review'
  | 'approved'
  | 'rejected';

export interface InvoiceRecord {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  sha256: string;
  status: InvoiceStatus;
  /** What produced the extraction, e.g. "workers-ai:@cf/google/gemma-4-26b-a4b-it" or "demo:stored". */
  source: string | null;
  original: InvoiceData | null;
  current: InvoiceData | null;
  uncertainFields: string[];
  embeddedInstructions: boolean;
  checks: CheckResult[];
  duplicates: DuplicateMatch[];
  processingMs: number | null;
  failureReason: string | null;
  documentAvailable: boolean;
  revision: number;
  createdAt: string;
  updatedAt: string;
  decidedAt: string | null;
}

export type AuditType =
  | 'uploaded'
  | 'extracted'
  | 'extraction_failed'
  | 'corrected'
  | 'confirmed'
  | 'revalidated'
  | 'approved'
  | 'rejected'
  | 'reopened'
  | 'document_purged';

export interface FieldChange {
  field: string;
  from: string | null;
  to: string | null;
}

export interface AuditEvent {
  id: string;
  invoiceId: string;
  type: AuditType;
  actor: 'system' | 'owner' | 'demo visitor';
  at: string;
  summary: string;
  note: string | null;
  changes: FieldChange[];
}

export interface Metrics {
  processed: number;
  approved: number;
  needsReview: number;
  duplicates: number;
  validationFailures: number;
  averageProcessingMs: number | null;
}
