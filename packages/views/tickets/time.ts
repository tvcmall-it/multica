/** Normalize ticket timestamps (API ISO strings and legacy mock "MM/DD HH:MM") for relative-time helpers. */
export function normalizeTicketTime(value: string | undefined | null): string {
  if (!value) return new Date().toISOString();
  const trimmed = value.trim();
  if (trimmed === "刚刚") return new Date().toISOString();
  // Check the legacy "MM/DD HH:MM" shape before `new Date()`: V8 accepts it
  // but fills in year 2001, which renders as "9134d ago" instead of this year.
  const legacy = trimmed.match(/^(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})$/);
  if (legacy) {
    const parsed = new Date(
      new Date().getFullYear(),
      Number(legacy[1]) - 1,
      Number(legacy[2]),
      Number(legacy[3]),
      Number(legacy[4]),
    );
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  const direct = new Date(trimmed);
  if (!Number.isNaN(direct.getTime())) return direct.toISOString();
  return new Date().toISOString();
}
