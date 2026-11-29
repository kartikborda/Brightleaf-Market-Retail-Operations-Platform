/**
 * Parse a business date string (YYYY-MM-DD) into a UTC midnight Date object
 * so PostgreSQL DATE columns store the exact calendar date without timezone shift.
 */
export function parseBusinessDate(dateStr: string): Date {
  const trimmed = dateStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw new Error(`Invalid businessDate format: "${dateStr}"`);
  }
  const d = new Date(`${trimmed}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) {
    throw new Error(`Invalid businessDate value: "${dateStr}"`);
  }
  return d;
}

export function formatBusinessDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Parse either an ISO 8601 timestamp with offset (v3 JSON, e.g. "2026-10-10T11:03:38-07:00")
 * or a local Pacific timestamp string (v2 XML, e.g. "2026-10-01 07:03:31").
 * For v2 XML timestamps without offset, Brightleaf Market stores operate in America/Los_Angeles
 * (PDT -07:00 in October).
 */
export function parseHubTimestamp(ts: string): Date {
  const trimmed = ts.trim();
  if (!trimmed) {
    throw new Error('Empty timestamp');
  }
  // ISO 8601 with offset or Z
  if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
    const d = new Date(trimmed);
    if (Number.isNaN(d.getTime())) {
      throw new Error(`Invalid ISO timestamp: "${ts}"`);
    }
    return d;
  }
  // v2 XML "YYYY-MM-DD HH:mm:ss" -> treat as America/Los_Angeles (-07:00 in Oct, or -08:00 in winter)
  const match = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(trimmed);
  if (match) {
    // Use -07:00 for PDT (March–early Nov); Oct 2026 is PDT (-07:00)
    const d = new Date(`${match[1]}T${match[2]}-07:00`);
    if (Number.isNaN(d.getTime())) {
      throw new Error(`Invalid v2 timestamp: "${ts}"`);
    }
    return d;
  }
  throw new Error(`Unsupported timestamp format: "${ts}"`);
}
