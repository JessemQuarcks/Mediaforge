/**
 * Passwords and sign-in sessions.
 *
 * - A password is kept only as a scrypt hash with a salt of its own. A
 *   sign-in with an address that has no account still costs a hash, so how
 *   long it takes says nothing about which addresses have accounts.
 * - A session is a random token the editor holds. The server keeps only
 *   its SHA-256: a copy of the database signs no one in. Sessions last 30
 *   days from their last use.
 * - Sign-in and registration are limited per address and per network
 *   address, so passwords can't be guessed at speed.
 */
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
export const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
/** A session's last use is written down at most this often. */
export const TOUCH_MS = 60 * 60 * 1000;

const derive = (password: string, salt: Buffer, N: number, r: number, p: number, keylen: number): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, keylen, { N, r, p, maxmem: 64 * 1024 * 1024 }, (error, key) => (error ? reject(error) : resolve(key)));
  });

/** "scrypt$N$r$p$salt$hash", salt and hash in base64. */
export const hashPassword = async (password: string): Promise<string> => {
  const salt = randomBytes(16);
  const key = await derive(password, salt, SCRYPT.N, SCRYPT.r, SCRYPT.p, SCRYPT.keylen);
  return ["scrypt", SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString("base64"), key.toString("base64")].join("$");
};

/** A hash to check against when there is no account: the same work, and never a match. */
const DUMMY = "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$" + Buffer.alloc(64).toString("base64");

export const verifyPassword = async (password: string, stored: string | null): Promise<boolean> => {
  const parts = (stored ?? DUMMY).split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, salt, hash] = parts;
  const expected = Buffer.from(hash, "base64");
  const key = await derive(password, Buffer.from(salt, "base64"), Number(n), Number(r), Number(p), expected.length);
  return stored !== null && key.length === expected.length && timingSafeEqual(key, expected);
};

export const newToken = (): string => randomBytes(32).toString("base64url");
export const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

/** A token as it arrives: the right shape, or nothing (it is never looked up otherwise). */
export const readToken = (raw: unknown): string | null => (typeof raw === "string" && /^[A-Za-z0-9_-]{43}$/.test(raw) ? raw : null);

/* ------------------------------------------------------------------ limits */

/**
 * At most `limit` attempts per key in any `windowMs`. Each key keeps the
 * times of its recent attempts; old ones fall away.
 */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  private limit: number;
  private windowMs: number;

  constructor(limit: number, windowMs: number) {
    this.limit = limit;
    this.windowMs = windowMs;
  }

  /** Count an attempt. False when the key is over its limit (the attempt is refused, and not counted). */
  take(key: string, now = Date.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 50_000) this.sweep(now);
    return true;
  }

  /** Seconds until the key may try again. */
  retryAfter(key: string, now = Date.now()): number {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    return recent.length < this.limit ? 0 : Math.ceil((recent[0] + this.windowMs - now) / 1000);
  }

  reset(key: string) {
    this.hits.delete(key);
  }

  private sweep(now: number) {
    for (const [key, times] of this.hits) if (times.every((t) => now - t >= this.windowMs)) this.hits.delete(key);
  }
}
