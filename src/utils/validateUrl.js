export function validateUrl(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, msg: "URL cannot be empty." };

  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  try {
    const u = new URL(withProtocol);
    if (!["http:", "https:"].includes(u.protocol))
      return { ok: false, msg: "Only http/https URLs are supported." };
    if (!u.hostname.includes("."))
      return { ok: false, msg: "Enter a valid domain (e.g. example.com)." };
    if (u.hostname === "localhost" || u.hostname === "127.0.0.1")
      return { ok: false, msg: "Localhost URLs can't be audited. Use a live URL." };
    return { ok: true, normalized: withProtocol };
  } catch {
    return { ok: false, msg: "Invalid URL. Try: https://yoursite.com" };
  }
}

export function friendlyError(err) {
  const msg = err.message || "";
  if (msg.startsWith("auth:"))
    return { message: "Your session is not valid.", hint: "Reload the page or sign in again." };
  if (msg.startsWith("limit:"))
    return { message: msg.replace("limit:", ""), hint: "Your allowance renews next month, or upgrade on the Pricing page." };
  if (msg.startsWith("ratelimit:"))
    return { message: "Too many audits.", hint: "Wait a few minutes and try again." };
  if (msg.startsWith("parse:"))
    return { message: msg.replace("parse:", ""), hint: "Try running the audit again." };
  if (msg.startsWith("empty:"))
    return { message: "Empty response from the AI.", hint: "Try again." };
  if (msg.includes("Failed to fetch") || msg.includes("NetworkError") || msg.includes("network"))
    return { message: "Can't reach the Rankpilot server.", hint: "Make sure the server is running and VITE_API_URL is correct." };
  return { message: msg, hint: "If this keeps happening, try a different URL." };
}
