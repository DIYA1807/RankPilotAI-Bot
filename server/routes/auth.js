import { Router } from "express";
import {
  hashPassword, verifyPassword, verifyAgainstDummy, normalizeEmail, validateEmail, validateName,
  validatePassword, cleanText, PASSWORD_RULES,
} from "../auth/password.js";
import {
  createUser, getUserWithHash, getUserHashById, updateProfile, setPasswordHash, isEmailTaken,
  createSession, deleteSession, deleteUserSessions, createResetToken, consumeResetToken, purgeExpired,
} from "../auth/store.js";
import { setSessionCookie, clearSessionCookie, requireAuth } from "../auth/middleware.js";
import { sendResetLink, emailDeliveryConfigured } from "../auth/mailer.js";
import { rateLimit, failureLimiter } from "../utils/rateLimit.js";

const MIN15 = 15 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const body = (req) => (req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {});
const str = (v) => (typeof v === "string" ? v : "");

export function createAuthRouter() {
  const router = Router();
  const registerLimit = rateLimit({ max: 10, windowMs: HOUR, message: "Too many sign-ups from this network. Try again later." });
  const loginLimit = rateLimit({ max: 30, windowMs: MIN15, message: "Too many sign-in attempts. Try again in a few minutes." });
  const loginFailures = failureLimiter({ max: 5, windowMs: MIN15 });
  const forgotLimit = rateLimit({ max: 5, windowMs: MIN15, message: "Too many reset requests. Try again in a few minutes." });
  const forgotEmailLimit = rateLimit({ max: 3, windowMs: MIN15, key: (req) => `e:${normalizeEmail(body(req).email)}`, message: "Too many reset requests. Try again in a few minutes." });
  const resetLimit = rateLimit({ max: 10, windowMs: MIN15, message: "Too many attempts. Try again in a few minutes." });
  const passwordLimit = rateLimit({ max: 10, windowMs: MIN15, key: (req) => `u:${req.user?.id ?? req.ip}`, message: "Too many password attempts. Try again in a few minutes." });

  setInterval(purgeExpired, HOUR).unref();

  const startSession = (res, user, status = 200) => {
    const s = createSession(user.id);
    setSessionCookie(res, s.token, s.maxAgeMs);
    res.status(status).json({ user, csrfToken: s.csrfToken });
  };

  router.get("/config", (req, res) => res.json({ emailDelivery: emailDeliveryConfigured, passwordRules: PASSWORD_RULES }));

  // Anonymous visitors get { user: null } (not an error), so the app can tell "signed out" from "failed".
  router.get("/me", (req, res) => {
    if (!req.user) return res.json({ user: null });
    res.json({ user: req.user, csrfToken: req.session.csrfToken });
  });

  router.post("/register", registerLimit, async (req, res) => {
    const b = body(req);
    const email = normalizeEmail(b.email);
    const name = cleanText(b.name, 200);
    const problem = validateName(name) || validateEmail(email) || validatePassword(str(b.password), { email });
    if (problem) return res.status(400).json({ error: problem, code: "invalid_input" });
    try {
      const user = createUser({ email, name, passwordHash: await hashPassword(b.password) });
      startSession(res, user, 201);
    } catch (err) {
      if (isEmailTaken(err)) return res.status(409).json({ error: "An account with this email already exists.", code: "email_taken" });
      console.error("Register failed:", err);
      res.status(500).json({ error: "Could not create the account. Please try again." });
    }
  });

  router.post("/login", loginLimit, async (req, res) => {
    const email = normalizeEmail(body(req).email);
    const password = str(body(req).password);
    const key = `${req.ip}|${email}`;
    if (!email || !password || password.length > 128) return res.status(400).json({ error: "Enter your email and password.", code: "invalid_input" });
    if (loginFailures.blocked(key)) return res.status(429).json({ error: "Too many failed attempts. Try again in a few minutes." });
    try {
      const row = getUserWithHash(email);
      const ok = row ? await verifyPassword(password, row.password_hash) : await verifyAgainstDummy(password);
      if (!ok) {
        loginFailures.fail(key);
        return res.status(401).json({ error: "Invalid email or password.", code: "invalid_credentials" });
      }
      loginFailures.reset(key);
      if (req.sessionToken) deleteSession(req.sessionToken); // a fresh session on every sign-in
      startSession(res, { id: row.id, email: row.email, name: row.name, company: row.company, createdAt: row.created_at });
    } catch (err) {
      console.error("Login failed:", err);
      res.status(500).json({ error: "Could not sign in. Please try again." });
    }
  });

  router.post("/logout", (req, res) => {
    if (req.sessionToken) deleteSession(req.sessionToken);
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  router.patch("/profile", requireAuth, (req, res) => {
    const b = body(req);
    const name = cleanText(b.name, 200);
    const company = cleanText(b.company, 200);
    const problem = validateName(name) || (company.length > 100 ? "Company must be 100 characters or fewer." : null);
    if (problem) return res.status(400).json({ error: problem, code: "invalid_input" });
    res.json({ user: updateProfile(req.user.id, { name, company }) });
  });

  router.post("/change-password", requireAuth, passwordLimit, async (req, res) => {
    const b = body(req);
    const row = getUserHashById(req.user.id);
    if (!row || !(await verifyPassword(str(b.currentPassword), row.password_hash))) {
      return res.status(403).json({ error: "Current password is incorrect.", code: "wrong_password" });
    }
    const problem = validatePassword(str(b.newPassword), { email: row.email });
    if (problem) return res.status(400).json({ error: problem, code: "invalid_input" });
    if (b.newPassword === b.currentPassword) return res.status(400).json({ error: "The new password must be different from the current one.", code: "invalid_input" });
    setPasswordHash(row.id, await hashPassword(b.newPassword));
    deleteUserSessions(row.id, req.session.hash); // sign out every other device
    res.json({ ok: true });
  });

  // Always the same answer, whether or not the email has an account.
  router.post("/forgot", forgotLimit, forgotEmailLimit, async (req, res) => {
    const email = normalizeEmail(body(req).email);
    if (validateEmail(email)) return res.status(400).json({ error: "Enter a valid email address.", code: "invalid_input" });
    try {
      const row = getUserWithHash(email);
      if (row) sendResetLink({ email: row.email, token: createResetToken(row.id) });
      else await hashPassword("timing"); // similar work for unknown emails
    } catch (err) {
      console.error("Password reset request failed:", err);
    }
    res.json({
      ok: true,
      message: emailDeliveryConfigured
        ? "If an account exists for that email, a reset link has been sent."
        : "If an account exists for that email, a reset link has been created. This server has no email service set up, so the administrator must provide the link.",
    });
  });

  router.post("/reset", resetLimit, async (req, res) => {
    const b = body(req);
    const problem = validatePassword(str(b.newPassword));
    if (problem) return res.status(400).json({ error: problem, code: "invalid_input" });
    const userId = consumeResetToken(str(b.token));
    if (!userId) return res.status(400).json({ error: "This reset link is invalid or has expired.", code: "invalid_token" });
    setPasswordHash(userId, await hashPassword(b.newPassword));
    deleteUserSessions(userId); // every device is signed out
    res.json({ ok: true });
  });

  return router;
}
