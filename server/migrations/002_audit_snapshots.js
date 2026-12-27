// Rebuilds the audits table so that:
//  - audits.user_id is a real foreign key to users (deleting a user deletes their audits),
//  - the numbers the dashboard needs (hostname, score method, issue counts) are columns, so lists,
//    counts and pagination are answered by SQL without parsing every stored report,
//  - lookups by owner, URL and host have indexes.
// The full audit result stays in the `result` column: it is the snapshot that comparisons use.
// Every existing row keeps its id, owner, URL, score, date and full result.
export const id = 2;
export const name = "audit snapshots: foreign key, summary columns, indexes";

const hostnameOf = (url) => {
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return String(url || "").toLowerCase(); }
};

export function up(db) {
  db.exec(`CREATE TABLE audits_new (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id        INTEGER REFERENCES users(id) ON DELETE CASCADE,
    url            TEXT NOT NULL,
    hostname       TEXT NOT NULL DEFAULT '',
    score          INTEGER NOT NULL,
    score_method   TEXT,
    issue_count    INTEGER NOT NULL DEFAULT 0,
    critical_count INTEGER NOT NULL DEFAULT 0,
    warning_count  INTEGER NOT NULL DEFAULT 0,
    info_count     INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT NOT NULL,
    result         TEXT NOT NULL
  )`);
  db.exec(`INSERT INTO audits_new (id, user_id, url, score, created_at, result)
           SELECT id, user_id, url, score, created_at, result FROM audits`);
  db.exec("UPDATE audits_new SET user_id = NULL WHERE user_id IS NOT NULL AND user_id NOT IN (SELECT id FROM users)");

  // Fill the new columns from each stored result (rows that cannot be read keep the defaults)
  const update = db.prepare(`UPDATE audits_new SET hostname = ?, score_method = ?, issue_count = ?,
    critical_count = ?, warning_count = ?, info_count = ? WHERE id = ?`);
  for (const row of db.prepare("SELECT id, url, result FROM audits_new").all()) {
    let full = null;
    try { full = JSON.parse(row.result); } catch { /* unreadable snapshot: keep defaults */ }
    const issues = Array.isArray(full?.issues) ? full.issues : [];
    const count = (sev) => issues.filter((i) => i?.severity === sev).length;
    update.run(hostnameOf(row.url), typeof full?.scoreMethod === "string" ? full.scoreMethod : null, issues.length,
      count("critical"), count("warning"), count("info"), row.id);
  }

  db.exec("DROP TABLE audits");
  db.exec("ALTER TABLE audits_new RENAME TO audits");
  db.exec("CREATE INDEX idx_audits_user_id ON audits (user_id, id DESC)");
  db.exec("CREATE INDEX idx_audits_user_url ON audits (user_id, url, id)");
  db.exec("CREATE INDEX idx_audits_user_host ON audits (user_id, hostname)");
}
