import { isIP } from 'node:net';
import type { Request, RequestHandler, Response } from 'express';
import { sendError } from '../errors';

// Rate limits for the public booking page (ADR-0004 slice 2). State is in-process memory, like
// Better Auth's limiter: correct only while the API runs as one instance (ADR-0009 checklist).

export interface RateLimitRule {
  max: number;
  windowMs: number;
}

/** Most keys kept; beyond it the oldest is dropped, so a flood of new keys cannot grow memory. */
const MAX_KEYS = 50_000;

/** Counts hits per key in fixed windows. */
export class FixedWindowLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();
  private nextSweep = 0;

  constructor(
    private readonly rule: RateLimitRule,
    private readonly now: () => number = Date.now,
    private readonly maxKeys: number = MAX_KEYS,
  ) {}

  /** Counts one hit. Returns null when allowed, or the seconds until the key's window ends. */
  hit(key: string): number | null {
    const now = this.now();
    if (now >= this.nextSweep) this.sweep(now);
    let bucket = this.buckets.get(key);
    if (bucket && bucket.resetAt <= now) {
      this.buckets.delete(key);
      bucket = undefined;
    }
    if (!bucket) {
      // Maps keep insertion order: the first key is the oldest window.
      if (this.buckets.size >= this.maxKeys) {
        const oldest = this.buckets.keys().next();
        if (!oldest.done) this.buckets.delete(oldest.value);
      }
      bucket = { count: 0, resetAt: now + this.rule.windowMs };
      this.buckets.set(key, bucket);
    }
    bucket.count += 1;
    if (bucket.count <= this.rule.max) return null;
    return Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  }

  /** The seconds until `key` may hit again, or null when it may now; counts nothing. */
  blockedFor(key: string): number | null {
    const now = this.now();
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now || bucket.count < this.rule.max) return null;
    return Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  }

  /** Drops ended windows, at most once per window length. */
  private sweep(now: number): void {
    this.nextSweep = now + this.rule.windowMs;
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
  }
}

/**
 * The client IP, from X-Forwarded-For, with Better Auth's rule (ADR-0009): a single valid address
 * is used; a chain or anything else gives null. In production the edge must overwrite this
 * header with the connecting client's address, or it can be forged.
 */
export function clientIp(req: Request): string | null {
  const header = req.headers['x-forwarded-for'];
  if (typeof header !== 'string') return null;
  const value = header.trim();
  return isIP(value) ? value : null;
}

/**
 * The first four 16-bit groups of a valid IPv6 address, normalised: "2001:db8:0:1". An embedded
 * IPv4 tail counts as its two groups.
 */
export function ipv6Prefix64(ip: string): string {
  const toGroups = (part: string): string[] =>
    part === ''
      ? []
      : part.split(':').flatMap((g) => {
          if (!g.includes('.')) return [g];
          const [a = 0, b = 0, c = 0, d = 0] = g.split('.').map(Number);
          return [((a << 8) | b).toString(16), ((c << 8) | d).toString(16)];
        });
  const [head = '', tail] = ip.toLowerCase().split('::');
  const left = toGroups(head);
  const right = tail === undefined ? [] : toGroups(tail);
  const groups =
    tail === undefined
      ? left
      : [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right];
  return groups
    .slice(0, 4)
    .map((g) => parseInt(g, 16).toString(16))
    .join(':');
}

/**
 * The limiter key for the request's client: an IPv4 address, or an IPv6 address's /64 network
 * (one host usually has a whole /64, so single addresses would give it unlimited keys). Without a
 * usable address, one shared key.
 */
export function clientKey(req: Request): string {
  const ip = clientIp(req);
  if (ip === null) return 'ip:unknown';
  if (isIP(ip) === 4) return `ip:${ip}`;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped?.[1]) return `ip:${mapped[1]}`;
  return `ip6:${ipv6Prefix64(ip)}`;
}

export const RATE_LIMITED_MESSAGE = 'Too many requests. Please try again in a few minutes.';

/** Answers 429 with Retry-After when the limiter refuses `key`; returns whether it did. */
export function refuseIfLimited(
  limiter: FixedWindowLimiter,
  key: string,
  req: Request,
  res: Response,
  logMessage = 'Public request rate-limited',
): boolean {
  const retryAfter = limiter.hit(key);
  if (retryAfter === null) return false;
  res.setHeader('Retry-After', String(retryAfter));
  req.log.warn(logMessage);
  sendError(res, 429, 'RATE_LIMITED', RATE_LIMITED_MESSAGE);
  return true;
}

/**
 * Limits requests per client (see clientKey). Every request counts: the web app's server-side
 * reads must forward the guest's X-Forwarded-For, or they share one bucket.
 */
export function limitByIp(limiter: FixedWindowLimiter): RequestHandler {
  return (req, res, next) => {
    if (!refuseIfLimited(limiter, clientKey(req), req, res)) next();
  };
}
