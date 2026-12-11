import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Short-lived bench passes.
 *
 * The bench's token is a long-lived secret. Rather than hand it to every browser, a trusted
 * server that holds it (the website, behind its access code) signs passes:
 *
 *     dbs1.<expiry, unix seconds>.<HMAC-SHA256(token, "deployable-bench-session:" + expiry), hex>
 *
 * The bench accepts a pass until it expires. No pass outlives MAX_LIFETIME, so even a pass that
 * leaks stops working within hours, and changing the token revokes every pass at once.
 */

export const SESSION_PREFIX = "dbs1";
export const MAX_LIFETIME_S = 24 * 60 * 60;

export function signSession(token: string, expiresAt: number): string {
  const sig = createHmac("sha256", token).update(`deployable-bench-session:${expiresAt}`).digest("hex");
  return `${SESSION_PREFIX}.${expiresAt}.${sig}`;
}

/** A pass that this bench's token did sign, but whose time is up: an honest caller that has not renewed yet, not a guess. */
export function sessionExpired(given: string, token: string, nowS = Math.floor(Date.now() / 1000)): boolean {
  const parts = given.split(".");
  if (parts.length !== 3 || parts[0] !== SESSION_PREFIX || !/^\d{9,11}$/.test(parts[1]!) || !/^[0-9a-f]{64}$/.test(parts[2]!)) return false;
  const exp = Number(parts[1]);
  const want = Buffer.from(signSession(token, exp));
  const got = Buffer.from(given);
  return exp <= nowS && got.length === want.length && timingSafeEqual(got, want);
}

export function sessionOk(given: string, token: string, nowS = Math.floor(Date.now() / 1000)): boolean {
  const parts = given.split(".");
  if (parts.length !== 3 || parts[0] !== SESSION_PREFIX || !/^\d{9,11}$/.test(parts[1]!) || !/^[0-9a-f]{64}$/.test(parts[2]!)) return false;
  const exp = Number(parts[1]);
  // Expired, or claiming a lifetime no signer issues.
  if (exp <= nowS || exp - nowS > MAX_LIFETIME_S + 60) return false;
  const want = Buffer.from(signSession(token, exp));
  const got = Buffer.from(given);
  return got.length === want.length && timingSafeEqual(got, want);
}
