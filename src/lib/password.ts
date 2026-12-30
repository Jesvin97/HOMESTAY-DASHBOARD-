import crypto from "crypto";
import bcrypt from "bcryptjs";
import { pepper } from "./crypto";

// Cloudflare's free plan allows about 10 ms of CPU per request, so bcrypt (~260 ms) can't run there.
// PBKDF2 (native Web Crypto) is then keyed with a secret that is NOT in the database: a leaked database alone can't be cracked.
// shortcut: 20,000 rounds is far below the usual advice; raise it if the Worker ever moves to a paid plan.
const ROUNDS = 20_000;

async function digest(pw: string, salt: Buffer, rounds: number): Promise<Buffer> {
  const key = await crypto.webcrypto.subtle.importKey("raw", Buffer.from(pw, "utf8"), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.webcrypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new Uint8Array(salt), iterations: rounds }, key, 256);
  return crypto.createHmac("sha256", pepper()).update(Buffer.from(bits)).digest();
}

export async function hashPassword(pw: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  return `p1$${ROUNDS}$${salt.toString("base64")}$${(await digest(pw, salt, ROUNDS)).toString("base64")}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  // Logins created before the change. Signing in once replaces the hash (run that once locally: it is too slow for the free plan).
  if (isOldHash(stored)) return bcrypt.compare(pw, stored);
  const [v, rounds, salt, hash] = stored.split("$");
  if (v !== "p1" || !hash) return false;
  const want = Buffer.from(hash, "base64");
  const got = await digest(pw, Buffer.from(salt, "base64"), Number(rounds));
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

export const isOldHash = (stored: string) => stored.startsWith("$2");

/** Checked when the email is unknown, so a wrong email takes as long as a wrong password. */
export const DUMMY_HASH = `p1$${ROUNDS}$${Buffer.alloc(16).toString("base64")}$${Buffer.alloc(32).toString("base64")}`;
