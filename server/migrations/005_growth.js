// Growth measurement and customer feedback, kept deliberately small and privacy-friendly.
//  - events_daily: counts per day (page views of public pages, audits run). No IP address, no user agent, no cookie,
//    no user id: only "how many" and an approximate "how many different visitors" (see growth.js).
//  - feedback: what a person chose to write. The email in "contact" is optional and only stored if they type it.
// Signups, activation, returning users, paid conversion and cancellations are NOT tracked here: they are
// calculated from the tables the app already needs (users, audits, subscriptions, payments).
export const id = 5;
export const name = "growth: daily event counters and customer feedback";

export function up(db) {
  db.exec(`
    CREATE TABLE events_daily (
      day       TEXT NOT NULL,                    -- UTC date, e.g. 2026-12-25
      name      TEXT NOT NULL,                    -- 'pageview', 'audit_anonymous', 'audit_member'
      path      TEXT NOT NULL DEFAULT '',         -- page name for page views, otherwise empty
      count     INTEGER NOT NULL DEFAULT 0,
      visitors  INTEGER NOT NULL DEFAULT 0,       -- approximate distinct visitors (daily-rotating, never stored)
      PRIMARY KEY (day, name, path)
    );

    CREATE TABLE feedback (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
      category    TEXT NOT NULL CHECK (category IN ('bug', 'idea', 'question', 'praise', 'cancelling', 'other')),
      rating      INTEGER CHECK (rating IS NULL OR rating BETWEEN 1 AND 5),
      message     TEXT NOT NULL,
      contact     TEXT,                           -- optional email typed by the person, only if they want a reply
      page        TEXT,                           -- which page of the app the form was opened from
      created_at  TEXT NOT NULL
    );
    CREATE INDEX idx_feedback_newest ON feedback (id DESC);
  `);
}
