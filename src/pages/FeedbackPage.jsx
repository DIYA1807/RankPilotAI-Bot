import { useState } from "react";
import { sendFeedback } from "../api/analytics";
import { PageHeader, Card } from "../components/ui";

const CATEGORIES = [
  { id: "idea", label: "An idea or a missing feature" },
  { id: "bug", label: "Something is broken" },
  { id: "question", label: "A question" },
  { id: "praise", label: "Something that worked well" },
  { id: "cancelling", label: "Why I am not upgrading, or am leaving" },
  { id: "other", label: "Something else" },
];

// Public page: anyone can send feedback. Nothing is collected beyond what is typed here.
export default function FeedbackPage({ user }) {
  const [category, setCategory] = useState("idea");
  const [message, setMessage] = useState("");
  const [rating, setRating] = useState("");
  const [contact, setContact] = useState("");
  const [state, setState] = useState({ busy: false, error: null, sent: false });

  const submit = async (e) => {
    e.preventDefault();
    setState({ busy: true, error: null, sent: false });
    try {
      await sendFeedback({ category, message, rating, contact });
      setMessage(""); setRating(""); setContact("");
      setState({ busy: false, error: null, sent: true });
    } catch (err) {
      setState({ busy: false, error: err.message, sent: false });
    }
  };

  return (
    <>
      <PageHeader title="Send feedback" subtitle="Tell us what is missing, confusing or broken. A real person reads every message." />
      <Card>
        <form className="stack" onSubmit={submit} style={{ maxWidth: 620 }}>
          <div className="field">
            <label htmlFor="fb-cat">What is this about?</label>
            <select id="fb-cat" className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
              {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="fb-msg">Your message</label>
            <textarea id="fb-msg" className="input" rows={6} maxLength={1000} required minLength={5} value={message} onChange={(e) => setMessage(e.target.value)}
              placeholder="What were you trying to do, and what happened?" />
            <small className="faint">{message.length}/1000. Please do not paste passwords or card numbers.</small>
          </div>
          <div className="field">
            <label htmlFor="fb-rating">How useful is RankPilot so far? (optional)</label>
            <select id="fb-rating" className="select" value={rating} onChange={(e) => setRating(e.target.value)}>
              <option value="">Prefer not to say</option>
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} out of 5</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="fb-contact">Email, only if you would like a reply (optional)</label>
            <input id="fb-contact" className="input" type="email" autoComplete="email" maxLength={120} value={contact} onChange={(e) => setContact(e.target.value)} placeholder={user ? "Leave empty to stay anonymous in this message" : "you@example.com"} />
            <small className="faint">{user ? "You are signed in, so this message is linked to your account. " : "You do not need an account. "}We use your email only to answer this message.</small>
          </div>
          {state.error && <div className="notice error" role="alert">✗ {state.error}</div>}
          {state.sent && <div className="notice" role="status">✓ Thank you. Your feedback was received.</div>}
          <div><button className="btn primary" type="submit" disabled={state.busy}>{state.busy ? "Sending…" : "Send feedback"}</button></div>
        </form>
      </Card>
    </>
  );
}
