import { useId } from "react";

// A labelled form input with an optional hint and error, wired up for screen readers.
export default function Field({ label, error, hint, type = "text", ...props }) {
  const id = useId();
  const describedBy = [error && `${id}-err`, hint && `${id}-hint`].filter(Boolean).join(" ") || undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} className={`input${error ? " invalid" : ""}`} type={type} aria-invalid={error ? "true" : undefined} aria-describedby={describedBy} {...props} />
      {hint && !error && <small id={`${id}-hint`} className="faint">{hint}</small>}
      {error && <small id={`${id}-err`} className="field-error">{error}</small>}
    </div>
  );
}
