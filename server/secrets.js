// Secrets: passwords and verification codes.
// Passwords use scrypt (Node's built-in KDF) with a per-secret random salt.
// The stored value is `scrypt$<salt-hex>$<hash-hex>`; the salt column in
// the users table is kept for schema compatibility and holds "scrypt".

import crypto from "node:crypto";

export function hashSecret(secret) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(secret, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

export function verifySecret(secret, stored) {
  if (!stored || typeof stored !== "string") return false;
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hashHex] = parts;
  try {
    const candidate = crypto.scryptSync(secret, salt, 64);
    const expected = Buffer.from(hashHex, "hex");
    if (candidate.length !== expected.length) return false;
    return crypto.timingSafeEqual(candidate, expected);
  } catch {
    return false;
  }
}

export function randomHex(bytes) {
  return crypto.randomBytes(bytes).toString("hex");
}

export function newVerifyCode() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
}
