// Password-reset delivery. No email provider is configured in this project, so nothing is emailed.
// In development the reset link is printed to the server console so the flow can be tried.
// In production nothing is printed (a link in a log is a credential); the server says plainly
// that no email was sent. To send real email, replace sendResetLink with a provider call.
export const emailDeliveryConfigured = false;

export function sendResetLink({ email, token }) {
  const base = (process.env.APP_URL || "http://localhost:5173").replace(/\/$/, "");
  const link = `${base}/#/reset-password?token=${encodeURIComponent(token)}`;
  if (process.env.NODE_ENV === "production") {
    console.warn("Password reset requested but email delivery is not configured: no email was sent.");
    return { sent: false };
  }
  console.log(`[DEV ONLY] Password reset link for ${email} (no email was sent): ${link}`);
  return { sent: false };
}
