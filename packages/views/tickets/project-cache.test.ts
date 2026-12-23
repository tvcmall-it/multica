// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createTtlCache } from "./project-cache";

describe("createTtlCache", () => {
  it("reuses cached values within TTL and reloads after expiry", async () => {
    let clock = 1000;
    const loader = vi.fn().mockResolvedValueOnce(["a"]).mockResolvedValueOnce(["b"]);
    const cache = createTtlCache(loader, 5000, () => clock);

    await expect(cache.get()).resolves.toEqual(["a"]);
    await expect(cache.get()).resolves.toEqual(["a"]);
    expect(loader).toHaveBeenCalledTimes(1);

    clock += 5001;
    await expect(cache.get()).resolves.toEqual(["b"]);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("deduplicates concurrent loads and supports force/invalidate", async () => {
    let resolve!: (value: string[]) => void;
    const loader = vi
      .fn()
      .mockImplementationOnce(() => new Promise<string[]>((r) => { resolve = r; }))
      .mockResolvedValueOnce(["forced"]);
    const cache = createTtlCache(loader, 60_000);

    const first = cache.get();
    const second = cache.get();
    expect(loader).toHaveBeenCalledTimes(1);
    resolve(["initial"]);
    await expect(first).resolves.toEqual(["initial"]);
    await expect(second).resolves.toEqual(["initial"]);

    await expect(cache.get(true)).resolves.toEqual(["forced"]);
    expect(loader).toHaveBeenCalledTimes(2);

    cache.invalidate();
    expect(cache.isFresh()).toBe(false);
  });
});
