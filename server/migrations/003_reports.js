// Report metadata: which user exported which audit, in which format, and when.
// The report files themselves are never stored: PDF, HTML and JSON are generated from the saved audit
// on demand, so there are no duplicate copies to keep in step or to leak.
export const id = 3;
export const name = "reports: export metadata per user and audit";

export function up(db) {
  db.exec(`
    CREATE TABLE reports (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      audit_id    INTEGER NOT NULL REFERENCES audits(id) ON DELETE CASCADE,
      format      TEXT NOT NULL CHECK (format IN ('json', 'html', 'pdf', 'summary')),
      created_at  TEXT NOT NULL
    );
    CREATE INDEX idx_reports_user ON reports (user_id, id DESC);
    CREATE INDEX idx_reports_audit ON reports (audit_id);
  `);
}
