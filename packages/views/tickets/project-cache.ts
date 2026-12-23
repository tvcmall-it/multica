export interface TtlCache<T> {
  get(force?: boolean): Promise<T>;
  invalidate(): void;
  isFresh(): boolean;
}

// Small single-flight TTL cache used for the cross-workspace project list.
// It keeps the synchronous ticket view-model cache from re-querying projects on
// every page/event while still allowing explicit invalidation after permission
// changes.
export function createTtlCache<T>(
  loader: () => Promise<T>,
  ttlMs: number,
  now: () => number = Date.now,
): TtlCache<T> {
  let value: T | undefined;
  let hasValue = false;
  let fetchedAt = 0;
  let inflight: Promise<T> | null = null;
  let generation = 0;

  const fresh = () => hasValue && now() - fetchedAt < ttlMs;

  return {
    get(force = false) {
      if (!force && fresh()) return Promise.resolve(value as T);
      if (!force && inflight) return inflight;
      const currentGeneration = ++generation;
      const request = loader()
        .then((next) => {
          if (currentGeneration === generation) {
            value = next;
            hasValue = true;
            fetchedAt = now();
          }
          return next;
        })
        .finally(() => {
          if (inflight === request) inflight = null;
        });
      inflight = request;
      return request;
    },
    invalidate() {
      generation += 1;
      value = undefined;
      hasValue = false;
      fetchedAt = 0;
      inflight = null;
    },
    isFresh() {
      return fresh();
    },
  };
}
