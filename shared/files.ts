export const MAX_FILE_BYTES = 4 * 1024 * 1024;
export const ACCEPTED = { 'application/pdf': 'PDF', 'image/png': 'PNG', 'image/jpeg': 'JPG' } as const;
export type AcceptedType = keyof typeof ACCEPTED;

/** Identify a file by its leading bytes. The name and declared type are never trusted. */
export function sniffType(bytes: Uint8Array): AcceptedType | null {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return 'application/pdf';
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  return null;
}

export type FileCheck = { ok: true; type: AcceptedType } | { ok: false; status: 400 | 413 | 415; message: string };

export function checkFile(bytes: Uint8Array): FileCheck {
  if (bytes.length === 0) return { ok: false, status: 400, message: 'The file is empty.' };
  if (bytes.length > MAX_FILE_BYTES) return { ok: false, status: 413, message: 'The file is larger than 4 MB.' };
  const type = sniffType(bytes);
  if (!type) return { ok: false, status: 415, message: 'Only PDF, PNG and JPG files are supported.' };
  // A truncated file wastes an AI call and cannot be previewed. The end markers are cheap to check.
  const tail = bytes.subarray(-2048);
  const has = (...sig: number[]) => tail.some((_, i) => sig.every((b, j) => tail[i + j] === b));
  const complete =
    type === 'application/pdf' ? has(0x25, 0x25, 0x45, 0x4f, 0x46) : type === 'image/png' ? has(0x49, 0x45, 0x4e, 0x44) : has(0xff, 0xd9);
  return complete ? { ok: true, type } : { ok: false, status: 400, message: 'The file is incomplete or damaged.' };
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Keep only a safe display name. */
export const safeFileName = (name: string): string =>
  name
    .replace(/^.*[\\/]/, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069"<>|:*?]/g, '')
    .trim()
    .slice(0, 120) || 'invoice';
