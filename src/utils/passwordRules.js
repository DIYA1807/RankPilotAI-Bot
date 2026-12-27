// Same rules as the server (server/auth/password.js), checked in the browser for instant feedback.
// The server is the one that really enforces them.
export const PASSWORD_RULES = "At least 10 characters with an uppercase letter, a lowercase letter and a number.";

export function passwordProblem(password) {
  if (!password) return "Enter a password.";
  if (password.length < 10) return "Password must be at least 10 characters.";
  if (password.length > 128) return "Password must be 128 characters or fewer.";
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    return "Password needs an uppercase letter, a lowercase letter and a number.";
  }
  return null;
}

export const emailProblem = (email) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email).trim()) ? null : "Enter a valid email address.";
