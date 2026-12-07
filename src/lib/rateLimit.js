import { TRUST_PROXY } from '../config.js';
import { DomainError } from '../domain/errors.js';
import { nowMs } from './clock.js';

// Fixed-window rate limiting per key (here: per client IP).
// createRateLimiter({ limit, windowMs, clock }) returns a limiter whose
// assertAllowed(key) throws RATE_LIMITED (HTTP 429) once `limit` attempts
// happened inside the current window; check(key) reports without throwing.

export const LOGIN_RATE_LIMIT = 10;
export const LOGIN_RATE_WINDOW_MS = 60 * 1000;
export const CHECKIN_RATE_LIMIT = 60;
export const CHECKIN_RATE_WINDOW_MS = 60 * 1000;

export function clientIp(request, trustProxy = TRUST_PROXY) {
  // X-Forwarded-For is client-spoofable unless a trusted proxy in front of
  // the app overwrites it, so it is honoured only when TRUST_PROXY is set
  // (see config.js / docs/hosting.md). Note the trade-off: behind a real
  // proxy WITHOUT trustProxy, every client shares the proxy's IP bucket.
  if (trustProxy) {
    const forwarded = request?.headers?.['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      return forwarded.split(',')[0].trim();
    }
  }
  return request?.socket?.remoteAddress || request?.connection?.remoteAddress || 'unknown';
}

export function createRateLimiter({ limit = LOGIN_RATE_LIMIT, windowMs = LOGIN_RATE_WINDOW_MS, clock } = {}) {
  if (!Number.isInteger(limit) || limit < 1) throw new TypeError('Rate limit must be a positive whole number');
  if (!Number.isFinite(windowMs) || windowMs < 1) throw new TypeError('Rate limit window must be positive');

  const buckets = new Map(); // key -> { count, resetAtMs }

  function prune(now) {
    // Opportunistic cleanup so the map cannot grow without bound.
    if (buckets.size < 1000) return;
    for (const [key, bucket] of buckets) {
      if (now >= bucket.resetAtMs) buckets.delete(key);
    }
  }

  function check(key) {
    const now = nowMs(clock);
    prune(now);
    let bucket = buckets.get(key);
    if (!bucket || now >= bucket.resetAtMs) {
      bucket = { count: 0, resetAtMs: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    return {
      allowed: bucket.count <= limit,
      limit,
      remaining: Math.max(0, limit - bucket.count),
      retryAfterMs: Math.max(0, bucket.resetAtMs - now),
      resetAt: new Date(bucket.resetAtMs).toISOString(),
    };
  }

  return {
    limit,
    windowMs,
    check,
    // Records one attempt; throws DomainError RATE_LIMITED when over.
    assertAllowed(key) {
      const result = check(key);
      if (!result.allowed) {
        throw new DomainError(
          'RATE_LIMITED',
          `Too many attempts. Please try again in ${Math.ceil(result.retryAfterMs / 1000)} seconds`,
          { retryAfterMs: result.retryAfterMs, limit },
        );
      }
      return result;
    },
    reset(key) {
      buckets.delete(key);
    },
  };
}

export const createLoginRateLimiter = (options = {}) =>
  createRateLimiter({ limit: LOGIN_RATE_LIMIT, windowMs: LOGIN_RATE_WINDOW_MS, ...options });

export const createCheckinRateLimiter = (options = {}) =>
  createRateLimiter({ limit: CHECKIN_RATE_LIMIT, windowMs: CHECKIN_RATE_WINDOW_MS, ...options });
