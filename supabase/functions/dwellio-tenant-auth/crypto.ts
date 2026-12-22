import { argon2idAsync } from "npm:@noble/hashes@2.4.0/argon2.js";

const encoder = new TextEncoder();
const params = { m: 19456, t: 2, p: 1, dkLen: 32, maxmem: 64 * 1024 * 1024 };
const prefix = "$argon2id$v=19$m=19456,t=2,p=1$";
const hashPattern = /^\$argon2id\$v=19\$m=19456,t=2,p=1\$([A-Za-z0-9+/]{22})\$([A-Za-z0-9+/]{43})$/;
// A fixed, deliberately unusable hash for constant-work unknown-account checks.
const dummy = prefix + "AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
function b64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/=+$/, "");
}
function unb64(value: string): Uint8Array {
  return Uint8Array.from(atob(value + "=".repeat((4 - value.length % 4) % 4)), c => c.charCodeAt(0));
}
export function isLoginPassword(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && encoder.encode(value).length <= 512;
}
// Prevent the most obvious four-digit choices; longer secrets are recommended.
function isCommonShortSecret(value: string): boolean {
  const common = new Set(["1234","4321","0000","1111","2222","3333","4444","5555","6666","7777","8888","9999","1212","1122","1230","2580","abcd","qwer","pass"]);
  return common.has(value.toLowerCase());
}
export function isNewPassword(value: unknown): value is string {
  return isLoginPassword(value) && [...value].length >= 4 && !isCommonShortSecret(value);
}
export async function hashPassword(password: string): Promise<string> {
  if (!isNewPassword(password)) throw new Error("Invalid password");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await argon2idAsync(encoder.encode(password), salt, params);
  const result = prefix + b64(salt) + "$" + b64(hash);
  hash.fill(0);
  return result;
}
export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  if (!isLoginPassword(password)) return false;
  const match = typeof stored === "string" ? hashPattern.exec(stored) : null;
  const parts = match ?? hashPattern.exec(dummy)!;
  const expected = unb64(parts[2]);
  const candidate = await argon2idAsync(encoder.encode(password), unb64(parts[1]), params);
  let difference = expected.length ^ candidate.length;
  for (let i = 0; i < candidate.length; i++) difference |= candidate[i] ^ expected[i];
  candidate.fill(0);
  return match !== null && difference === 0;
}
function hex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}
export function issueToken(): string {
  return "dwellio_t1_" + hex(crypto.getRandomValues(new Uint8Array(32)));
}
export async function tokenDigest(token: string): Promise<string> {
  if (!/^dwellio_t1_[0-9a-f]{64}$/.test(token)) throw new Error("Invalid token");
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(token))));
}
export function makeTemporaryPassword(): string {
  return "Dw-" + b64(crypto.getRandomValues(new Uint8Array(18))).replace(/\+/g, "-").replace(/\//g, "_");
}



// Production uses a high-entropy server-only pepper, independent of the DB.
// HMAC before Argon2id prevents a database-only leak from exposing easy PINs.
export async function createPepperedPasswordOps(pepper: string) {
  if (!/^[0-9a-f]{64}$/i.test(pepper)) throw new Error("DWELLIO_PASSWORD_PEPPER must be 32 random bytes encoded as 64 hex characters");
  const keyBytes = Uint8Array.from(pepper.match(/../g)!, b => parseInt(b, 16));
  const key = await crypto.subtle.importKey("raw", keyBytes, {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
  keyBytes.fill(0);
  async function derive(password: string): Promise<string> {
    const digest = await crypto.subtle.sign("HMAC", key, encoder.encode("dwellio-password-v1\0"+password));
    return hex(new Uint8Array(digest));
  }
  return {
    async hash(password: string) {
      if (!isNewPassword(password)) throw new Error("Invalid password");
      return hashPassword(await derive(password));
    },
    async verify(password: string, stored: string | null) {
      if (!isLoginPassword(password)) return false;
      return verifyPassword(await derive(password), stored);
    },
  };
}
