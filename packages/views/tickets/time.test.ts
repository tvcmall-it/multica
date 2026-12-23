// @vitest-environment node
import { describe, expect, it } from "vitest";
import { normalizeTicketTime } from "./time";

describe("normalizeTicketTime", () => {
  it("keeps ISO timestamps unchanged", () => {
    expect(normalizeTicketTime("2026-12-01T10:00:00.000Z")).toBe(
      "2026-12-01T10:00:00.000Z",
    );
  });

  it("parses legacy MM/DD HH:MM as the current year instead of 2001", () => {
    const normalized = normalizeTicketTime("12/08 14:20");
    const parsed = new Date(normalized);
    expect(parsed.getFullYear()).toBe(new Date().getFullYear());
    expect(parsed.getMonth()).toBe(11);
    expect(parsed.getDate()).toBe(8);
    expect(parsed.getHours()).toBe(14);
    expect(parsed.getMinutes()).toBe(20);
  });

  it("maps the immediate marker and invalid values to now", () => {
    const before = Date.now();
    expect(new Date(normalizeTicketTime("刚刚")).getTime()).toBeGreaterThanOrEqual(before);
    expect(new Date(normalizeTicketTime("not-a-date")).getTime()).toBeGreaterThanOrEqual(before);
  });
});
