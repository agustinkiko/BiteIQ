/** A sliding window per person. Photo reads cost the person money at their provider. */
export function createUserRateLimiter(options: { max: number; windowMs: number; now?: () => number }) {
  const now = options.now ?? Date.now;
  const hits = new Map<string, number[]>();

  return {
    /** True when the person may make one more request now, and counts it. */
    take(userId: string): boolean {
      const time = now();
      const recent = (hits.get(userId) ?? []).filter((at) => time - at < options.windowMs);
      if (recent.length >= options.max) {
        hits.set(userId, recent);
        return false;
      }
      recent.push(time);
      hits.set(userId, recent);
      return true;
    },
  };
}
