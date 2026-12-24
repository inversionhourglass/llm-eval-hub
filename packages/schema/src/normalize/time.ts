const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Parse a timestamp or YYYY-MM-DD date string into UTC epoch milliseconds.
 * Date-only strings are treated as UTC midnight (00:00:00.000Z).
 */
export function parseTimestampMs(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;
  if (DATE_ONLY_RE.test(s)) {
    const ms = Date.parse(`${s}T00:00:00.000Z`);
    return Number.isFinite(ms) ? ms : null;
  }
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Parse a filter boundary (`dateFrom` / `dateTo`) into UTC epoch milliseconds.
 * Date-only `end` bounds expand to end-of-day (23:59:59.999Z) so same-day items match.
 */
export function parseDateBoundMs(
  raw: string | null | undefined,
  bound: 'start' | 'end',
): number | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;
  if (DATE_ONLY_RE.test(s)) {
    const suffix = bound === 'end' ? 'T23:59:59.999Z' : 'T00:00:00.000Z';
    const ms = Date.parse(`${s}${suffix}`);
    return Number.isFinite(ms) ? ms : null;
  }
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Normalize a timestamp or date string to UTC ISO-8601 format.
 */
export function normalizeIsoTimestamp(raw: string | null | undefined): string | null {
  const ms = parseTimestampMs(raw);
  if (ms === null) return null;
  return new Date(ms).toISOString();
}
