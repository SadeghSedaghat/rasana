/** Text / identifier helpers shared by API, worker and tests. */

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * Normalises free-text input: removes control characters, collapses excessive whitespace
 * and trims. Product descriptions are stored and rendered as plain text (never HTML),
 * so any markup is kept inert by construction.
 */
export function sanitizePlainText(input: string, opts: { maxLength?: number; multiline?: boolean } = {}): string {
  let out = input.replace(CONTROL_CHARS, '');
  out = opts.multiline ? out.replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n') : out.replace(/\s+/g, ' ');
  out = out.trim();
  if (opts.maxLength && out.length > opts.maxLength) out = out.slice(0, opts.maxLength);
  return out;
}

/** Strips characters that have no business being in a SKU / slug. */
export function normalizeSku(input: string): string {
  return input.trim().toUpperCase().replace(/\s+/g, '-').replace(/[^A-Z0-9._-]/g, '').slice(0, 64);
}

export function slugify(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9\u0600-\u06FF-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}

/** Converts Persian / Arabic digits to ASCII digits and normalises an Iranian mobile number. */
export function normalizePhone(input: string | null | undefined): string | null {
  if (!input) return null;
  let value = input
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[\s\-()]/g, '');
  if (value.startsWith('+98')) value = '0' + value.slice(3);
  else if (value.startsWith('0098')) value = '0' + value.slice(4);
  else if (value.startsWith('98') && value.length === 12) value = '0' + value.slice(2);
  else if (value.startsWith('9') && value.length === 10) value = '0' + value;
  if (!/^[0-9]{6,15}$/.test(value)) return null;
  return value;
}

export function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

/** Parses a positive integer amount from string/number; returns null when invalid. */
export function parseAmount(value: unknown): number | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value === 'string' && /^\d{1,15}$/.test(value)) {
    const n = Number(value);
    return Number.isSafeInteger(n) ? n : null;
  }
  return null;
}
