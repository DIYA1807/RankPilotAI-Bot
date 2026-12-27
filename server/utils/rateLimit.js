// In-memory sliding-window limiter. Defaults match the original behaviour (per IP, audit message).
// Options: key(req) picks what is counted (e.g. IP + email), message is the 429 text.
export function rateLimit({ max, windowMs, key = (req) => req.ip, message = "Too many audits. Please wait a minute." }) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const k = key(req);
    const recent = (hits.get(k) || []).filter((t) => now - t < windowMs);
    if (recent.length >= max) {
      res.set("Retry-After", String(Math.ceil((windowMs - (now - recent[0])) / 1000)));
      return res.status(429).json({ error: message });
    }
    hits.set(k, [...recent, now]);
    if (hits.size > 5000) for (const [id, times] of hits) if (!times.some((t) => now - t < windowMs)) hits.delete(id); // forget idle keys
    next();
  };
}

// Counts only failed attempts (for login): blocked() is true after too many recent failures,
// fail() records one, reset() clears the key after a success.
export function failureLimiter({ max, windowMs }) {
  const fails = new Map();
  const recent = (k, now) => (fails.get(k) || []).filter((t) => now - t < windowMs);
  return {
    blocked: (k) => recent(k, Date.now()).length >= max,
    fail: (k) => {
      const now = Date.now();
      fails.set(k, [...recent(k, now), now]);
      if (fails.size > 5000) for (const [id] of fails) if (!recent(id, now).length) fails.delete(id);
    },
    reset: (k) => fails.delete(k),
  };
}
