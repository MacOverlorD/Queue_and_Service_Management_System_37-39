// H-03 (G-03): failed-login limit per email and client IP. In memory, so the limit is per instance.
type Failures = { count: number; resetAt: number };

const positive = (value: string | undefined, fallback: number): number => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export function createLoginLimiter(env: NodeJS.ProcessEnv = process.env) {
  const max = positive(env.LOGIN_MAX_ATTEMPTS, 10);
  const windowMs = positive(env.LOGIN_WINDOW_MINUTES, 15) * 60 * 1000;
  const failures = new Map<string, Failures>();

  const current = (key: string, now: number): Failures | undefined => {
    const entry = failures.get(key);
    if (entry && entry.resetAt <= now) {
      failures.delete(key);
      return undefined;
    }
    return entry;
  };

  return {
    retryAfterSeconds(key: string, now = Date.now()): number | undefined {
      const entry = current(key, now);
      return entry && entry.count >= max ? Math.ceil((entry.resetAt - now) / 1000) : undefined;
    },
    recordFailure(key: string, now = Date.now()): void {
      const entry = current(key, now);
      failures.set(key, entry ? { ...entry, count: entry.count + 1 } : { count: 1, resetAt: now + windowMs });
      for (const other of failures.keys()) current(other, now);
    },
    reset(key: string): void {
      failures.delete(key);
    },
  };
}
