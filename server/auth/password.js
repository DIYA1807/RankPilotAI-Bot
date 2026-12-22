// Password hashing (scrypt from node:crypto, so no extra dependency) and input validation.
import crypto from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(crypto.scrypt);
const N = 16384, R = 8, P = 1, KEYLEN = 64;

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, KEYLEN, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export async function verifyPassword(password, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, salt, hash] = parts;
  const expected = Buffer.from(hash, "base64");
  const actual = await scrypt(password, Buffer.from(salt, "base64"), expected.length, { N: Number(n), r: Number(r), p: Number(p) });
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

// Used when the email does not exist, so a login takes about the same time either way.
let dummy;
export async function verifyAgainstDummy(password) {
  dummy ||= await hashPassword("rankpilot-dummy-password");
  await verifyPassword(password, dummy);
  return false;
}

const COMMON = new Set(["password", "password1", "password123", "123456789", "1234567890", "qwerty123", "letmein123", "iloveyou1", "admin12345", "welcome123"]);

export function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function validateEmail(email) {
  if (!email) return "Email is required.";
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return "Enter a valid email address.";
  return null;
}

export function cleanText(value, max) {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, max) : "";
}

export function validateName(name) {
  if (!name) return "Name is required.";
  if (name.length > 80) return "Name must be 80 characters or fewer.";
  return null;
}

// Returns an error message, or null when the password is acceptable.
export function validatePassword(password, { email = "" } = {}) {
  if (typeof password !== "string" || !password) return "Password is required.";
  if (password.length < 10) return "Password must be at least 10 characters.";
  if (password.length > 128) return "Password must be 128 characters or fewer.";
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    return "Password needs an uppercase letter, a lowercase letter and a number.";
  }
  if (COMMON.has(password.toLowerCase())) return "That password is too common.";
  if (email && password.toLowerCase() === email.toLowerCase()) return "Password must not be your email.";
  return null;
}

export const PASSWORD_RULES = "At least 10 characters with an uppercase letter, a lowercase letter and a number.";
