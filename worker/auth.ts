const encoder = new TextEncoder();
const SESSION_HOURS = 8;
export const COOKIE = '__Host-ii_session';
/** Short keys can be guessed, so the workspace stays closed until a long one is configured. */
export const MIN_KEY_LENGTH = 24;

async function hmac(secret: string, message: string): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', key, encoder.encode(message));
}
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

/** Compare fixed-length digests so neither length nor content leaks through timing. */
async function safeEqual(a: string, b: string): Promise<boolean> {
  const salt = crypto.randomUUID();
  return crypto.subtle.timingSafeEqual(await hmac(salt, a), await hmac(salt, b));
}

export const checkAccessKey = (given: string, expected: string) => safeEqual(given, expected);

export async function createSession(secret: string, now = Date.now()): Promise<string> {
  const expires = now + SESSION_HOURS * 3_600_000;
  return `${expires}.${hex(await hmac(secret, `session:${expires}`))}`;
}

export async function verifySession(token: string | undefined, secret: string, now = Date.now()): Promise<boolean> {
  const match = /^(\d{13})\.([0-9a-f]{64})$/.exec(token ?? '');
  if (!match || Number(match[1]) <= now) return false;
  return safeEqual(match[2]!, hex(await hmac(secret, `session:${match[1]}`)));
}

export const sessionCookie = (value: string) =>
  `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${value ? SESSION_HOURS * 3600 : 0}`;
