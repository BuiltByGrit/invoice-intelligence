import { useEffect, useRef, useState, type AnchorHTMLAttributes, type ReactNode } from 'react';
import type { CheckStatus, InvoiceStatus } from '../shared/types';

const PATHS = {
  passed: 'm5 12.5 4.5 4.5L19 7.5',
  warning: 'M12 7v6.5M12 17v.01',
  failed: 'm7 7 10 10M17 7 7 17',
  upload: 'M12 16V4M7 9l5-5 5 5M4 16v4h16v-4',
  arrow: 'M4 12h16M14 6l6 6-6 6',
  back: 'M20 12H4M10 6l-6 6 6 6',
  download: 'M12 4v12M7 11l5 5 5-5M4 20h16',
  plus: 'M12 5v14M5 12h14',
};
export const Icon = ({ name }: { name: keyof typeof PATHS }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d={PATHS[name]} />
  </svg>
);

const CHECK_LABEL = { passed: 'Passed', warning: 'Warning', failed: 'Failed' };
export const CheckBadge = ({ status }: { status: CheckStatus }) => (
  <span className={`badge ${status}`}>
    <Icon name={status} />
    {CHECK_LABEL[status]}
  </span>
);

const STATUS: Record<InvoiceStatus, [string, string]> = {
  uploaded: ['Not yet read', 'neutral'],
  extracting: ['Reading', 'neutral'],
  extraction_failed: ['Reading failed', 'failed'],
  needs_review: ['Needs review', 'info'],
  approved: ['Approved', 'passed'],
  rejected: ['Rejected', 'neutral'],
};
export const StatusPill = ({ status }: { status: InvoiceStatus }) => <span className={`pill ${STATUS[status][1]}`}>{STATUS[status][0]}</span>;

export function navigate(to: string) {
  history.pushState(null, '', to);
  dispatchEvent(new PopStateEvent('popstate'));
  scrollTo(0, 0);
}
export function usePath() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const update = () => setPath(location.pathname);
    addEventListener('popstate', update);
    return () => removeEventListener('popstate', update);
  }, []);
  return path;
}
export function Link({ href, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return (
    <a
      {...rest}
      href={href}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        navigate(href);
      }}
    />
  );
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby="dialog-title" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <h2 id="dialog-title">{title}</h2>
      {children}
    </dialog>
  );
}

export function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const formatTime = (iso: string) => new Date(iso).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' });
export const formatDuration = (ms: number | null) =>
  ms == null ? '—' : ms < 10 ? `${ms.toFixed(1)} ms` : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;

const FIELD_NAMES: Record<string, string> = {
  vendorName: 'Vendor name',
  vendorAddress: 'Vendor address',
  invoiceNumber: 'Invoice number',
  invoiceDate: 'Invoice date',
  dueDate: 'Due date',
  currency: 'Currency',
  poNumber: 'Purchase order',
  subtotal: 'Subtotal',
  discount: 'Discount',
  shipping: 'Shipping',
  taxNote: 'Tax note',
  total: 'Total',
  description: 'description',
  quantity: 'quantity',
  unitPrice: 'unit price',
  type: 'type',
  ratePercent: 'rate',
  amount: 'amount',
  taxableAmount: 'taxable amount',
};
export function fieldName(path: string): string {
  const [root = '', index, leaf] = path.split('.');
  if (root === 'lineItems' || root === 'taxes') {
    return `${root === 'taxes' ? 'Tax' : 'Line'} ${Number(index) + 1}${leaf ? ` ${leaf === 'total' ? 'total' : (FIELD_NAMES[leaf] ?? leaf)}` : ''}`;
  }
  return FIELD_NAMES[root] ?? (root === 'currencyMentions' ? 'Currencies named' : root);
}
