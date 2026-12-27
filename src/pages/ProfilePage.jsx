import { useState } from "react";
import { changePassword } from "../api/auth";
import Field from "../components/Field";
import { PageHeader, Card, formatDate } from "../components/ui";
import { PASSWORD_RULES, passwordProblem } from "../utils/passwordRules";

function ProfileForm({ auth }) {
  const { user } = auth;
  const [name, setName] = useState(user.name);
  const [company, setCompany] = useState(user.company || "");
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setSaved(false);
    if (!name.trim()) return setError("Enter your name.");
    setError(null);
    setBusy(true);
    try {
      await auth.updateProfile({ name: name.trim(), company: company.trim() });
      setSaved(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Profile">
      <form onSubmit={submit} noValidate className="stack" style={{ maxWidth: 460 }}>
        <Field label="Email" value={user.email} disabled hint="Your sign-in email cannot be changed here." readOnly />
        <Field label="Name" value={name} onChange={(e) => { setName(e.target.value); setSaved(false); }} maxLength={80} />
        <Field label="Company (optional)" value={company} onChange={(e) => { setCompany(e.target.value); setSaved(false); }} maxLength={100} />
        {error && <div className="notice error" role="alert">✗ {error}</div>}
        {saved && <div className="notice ok" role="status">✓ Profile saved.</div>}
        <div className="row"><button className="btn primary" type="submit" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button></div>
      </form>
    </Card>
  );
}

function PasswordForm() {
  const [form, setForm] = useState({ current: "", next: "", confirm: "" });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => { setForm((f) => ({ ...f, [key]: e.target.value })); setDone(false); };

  const submit = async (e) => {
    e.preventDefault();
    setDone(false);
    setFormError(null);
    const next = {
      current: form.current ? null : "Enter your current password.",
      next: passwordProblem(form.next) || (form.next === form.current ? "Choose a different password." : null),
      confirm: form.confirm === form.next ? null : "Passwords do not match.",
    };
    setErrors(next);
    if (Object.values(next).some(Boolean)) return;
    setBusy(true);
    try {
      await changePassword(form.current, form.next);
      setForm({ current: "", next: "", confirm: "" });
      setDone(true);
    } catch (err) {
      if (err.code === "wrong_password") setErrors({ current: err.message });
      else setFormError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Change password" aside="signs out your other devices">
      <form onSubmit={submit} noValidate className="stack" style={{ maxWidth: 460 }}>
        <Field label="Current password" type="password" autoComplete="current-password" value={form.current} onChange={set("current")} error={errors.current} />
        <Field label="New password" type="password" autoComplete="new-password" value={form.next} onChange={set("next")} error={errors.next} hint={PASSWORD_RULES} />
        <Field label="Confirm new password" type="password" autoComplete="new-password" value={form.confirm} onChange={set("confirm")} error={errors.confirm} />
        {formError && <div className="notice error" role="alert">✗ {formError}</div>}
        {done && <div className="notice ok" role="status">✓ Password changed. Your other devices were signed out.</div>}
        <div className="row"><button className="btn primary" type="submit" disabled={busy}>{busy ? "Changing…" : "Change password"}</button></div>
      </form>
    </Card>
  );
}

export default function ProfilePage({ auth }) {
  return (
    <div className="stack">
      <PageHeader title="Your profile" subtitle={`Member since ${formatDate(auth.user.createdAt)}`}>
        <button className="btn" onClick={auth.logout}>Sign out</button>
      </PageHeader>
      <ProfileForm auth={auth} />
      <PasswordForm />
    </div>
  );
}
