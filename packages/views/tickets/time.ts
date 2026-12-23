/** Normalize ticket timestamps (API ISO strings and legacy mock "MM/DD HH:MM") for relative-time helpers. */
export function normalizeTicketTime(value: string | undefined | null): string {
  if (!value) return new Date().toISOString();
  const direct = new Date(value);
  if (!Number.isNaN(direct.getTime())) return direct.toISOString();
  if (value.trim() === "刚刚") return new Date().toISOString();
  const match = value.trim().match(/^(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})$/);
  if (match) {
    const year = new Date().getFullYear();
    const parsed = new Date(
      year,
      Number(match[1]) - 1,
      Number(match[2]),
      Number(match[3]),
      Number(match[4]),
    );
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return new Date().toISOString();
}
