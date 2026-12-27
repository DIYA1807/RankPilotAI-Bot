import { useEffect, useState } from "react";
import { requestPasswordReset, resetPassword } from "../api/auth";
import { hrefFor } from "../hooks/useHashRoute";
import Field from "../components/Field";
import { PASSWORD_RULES, passwordProblem, emailProblem } from "../utils/passwordRules";

// Centered card used by every signed-out screen.
export function AuthLayout({ title, subtitle, children, footer }) {
  return (
    <div className="auth-page">
      <div className="auth-card card">
        <div className="brand" style={{ padding: 0, marginBottom: 18 }}>
          <div className="brand-mark" aria-hidden="true">R</div>
          <div>
            <div className="brand-name">RankPilot AI</div>
            <div className="brand-sub">SEO audits and AI fixes</div>
          </div>
        </div>
        <h1>{title}</h1>
        {subtitle && <p className="muted" style={{ marginTop: 4 }}>{subtitle}</p>}
        <div style={{ marginTop: 18 }}>{children}</div>
        {footer && <div className="auth-foot">{footer}</div>}
      </div>
    </div>
  );
}

const PublicAuditLink = () => (
  <a href={hrefFor("audit")}>Run a free audit without an account</a>
);

function FormError({ message }) {
  return message ? <div className="notice error" role="alert">✗ {message}</div> : null;
}

// ---------- Login ----------
export function LoginPage({ auth, params }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const next = { email: emailProblem(email), password: password ? null : "Enter your password." };
    setErrors(next);
    setFormError(null);
    if (next.email || next.password) return;
    setBusy(true);
    try {
      await auth.login(email.trim(), password); // App.jsx moves to the requested page once signed in
    } catch (err) {
      setFormError(err.message);
      setPassword("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title="Sign in"
      subtitle="Welcome back. Your audits and reports are private to your account."
      footer={<><span>New here? <a href={hrefFor("signup", params.next ? { next: params.next } : undefined)}>Create an account</a></span><PublicAuditLink /></>}
    >
      <form onSubmit={submit} noValidate className="stack">
        {auth.expired && <div className="notice" role="status">Your session ended. Please sign in again.</div>}
        <FormError message={formError} />
        <Field label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} autoFocus />
        <Field label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} />
        <div className="row spread">
          <a href={hrefFor("forgot-password")}>Forgot password?</a>
          <button className="btn primary" type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        </div>
      </form>
    </AuthLayout>
  );
}

// ---------- Sign up ----------
export function SignupPage({ auth, params }) {
  const [form, setForm] = useState({ name: "", email: "", password: "", confirm: "" });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    const next = {
      name: form.name.trim() ? null : "Enter your name.",
      email: emailProblem(form.email),
      password: passwordProblem(form.password),
      confirm: form.confirm === form.password ? null : "Passwords do not match.",
    };
    setErrors(next);
    setFormError(null);
    if (Object.values(next).some(Boolean)) return;
    setBusy(true);
    try {
      await auth.register({ name: form.name.trim(), email: form.email.trim(), password: form.password });
    } catch (err) {
      if (err.code === "email_taken") setErrors({ email: err.message });
      else setFormError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title="Create your account"
      subtitle="Save your audits, track progress and use the AI assistant."
      footer={<><span>Already have an account? <a href={hrefFor("login", params.next ? { next: params.next } : undefined)}>Sign in</a></span><PublicAuditLink /></>}
    >
      <form onSubmit={submit} noValidate className="stack">
        <FormError message={formError} />
        <Field label="Name" autoComplete="name" value={form.name} onChange={set("name")} error={errors.name} maxLength={80} autoFocus />
        <Field label="Email" type="email" autoComplete="email" value={form.email} onChange={set("email")} error={errors.email} />
        <Field label="Password" type="password" autoComplete="new-password" value={form.password} onChange={set("password")} error={errors.password} hint={PASSWORD_RULES} />
        <Field label="Confirm password" type="password" autoComplete="new-password" value={form.confirm} onChange={set("confirm")} error={errors.confirm} />
        <button className="btn primary" type="submit" disabled={busy}>{busy ? "Creating account…" : "Create account"}</button>
      </form>
    </AuthLayout>
  );
}

// ---------- Forgot password ----------
export function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    const problem = emailProblem(email);
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      setDone((await requestPasswordReset(email.trim())).message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title="Reset your password"
      subtitle="Enter your account email. The reset link works once and expires after 30 minutes."
      footer={<a href={hrefFor("login")}>← Back to sign in</a>}
    >
      {done ? (
        <div className="stack">
          <div className="notice ok" role="status">{done}</div>
          <p className="faint" style={{ margin: 0 }}>Running locally? The link is printed in the terminal where the server runs (development mode only).</p>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="stack">
          <Field label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={error} autoFocus />
          <button className="btn primary" type="submit" disabled={busy}>{busy ? "Sending…" : "Create reset link"}</button>
        </form>
      )}
    </AuthLayout>
  );
}

// ---------- Reset password ----------
export function ResetPasswordPage({ params }) {
  const [token] = useState(params.token || ""); // kept in memory, then removed from the address bar
  const [form, setForm] = useState({ password: "", confirm: "" });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (params.token) window.history.replaceState(null, "", hrefFor("reset-password"));
  }, [params.token]);

  const submit = async (e) => {
    e.preventDefault();
    const next = { password: passwordProblem(form.password), confirm: form.confirm === form.password ? null : "Passwords do not match." };
    setErrors(next);
    setFormError(null);
    if (next.password || next.confirm) return;
    setBusy(true);
    try {
      await resetPassword(token, form.password);
      setDone(true);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (!token && !done) {
    return (
      <AuthLayout title="Reset link missing" footer={<a href={hrefFor("login")}>← Back to sign in</a>}>
        <div className="notice error" role="alert">This page needs the link from your reset request. <a href={hrefFor("forgot-password")}>Request a new link</a>.</div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Choose a new password" footer={<a href={hrefFor("login")}>← Back to sign in</a>}>
      {done ? (
        <div className="stack">
          <div className="notice ok" role="status">✓ Your password was changed. All devices were signed out.</div>
          <a className="btn primary" href={hrefFor("login")}>Sign in</a>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="stack">
          <FormError message={formError} />
          {formError && <a href={hrefFor("forgot-password")}>Request a new link</a>}
          <Field label="New password" type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} error={errors.password} hint={PASSWORD_RULES} autoFocus />
          <Field label="Confirm new password" type="password" autoComplete="new-password" value={form.confirm} onChange={(e) => setForm((f) => ({ ...f, confirm: e.target.value }))} error={errors.confirm} />
          <button className="btn primary" type="submit" disabled={busy}>{busy ? "Saving…" : "Change password"}</button>
        </form>
      )}
    </AuthLayout>
  );
}
