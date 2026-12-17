'use strict';

// Why a CV was flagged. Fixed sentences, counts and page numbers only: never CV text.
function CreateSecurityFlagStore(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS security_flags (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' application_id INTEGER NOT NULL REFERENCES vacancy_applications(id) ON DELETE CASCADE,' +
    ' flag_type TEXT NOT NULL,' +
    " severity TEXT NOT NULL CHECK (severity IN ('REVIEW', 'INFO'))," +
    ' detail TEXT NOT NULL,' +
    ' page INTEGER,' +
    " created_at TEXT NOT NULL DEFAULT (datetime('now'))" +
    ');' +
    'CREATE INDEX IF NOT EXISTS idx_security_flags_application ON security_flags(application_id);'
  );
  const remove = db.prepare('DELETE FROM security_flags WHERE application_id = ?');
  const insert = db.prepare('INSERT INTO security_flags (application_id, flag_type, severity, detail, page) VALUES (?, ?, ?, ?, ?)');
  const list = db.prepare('SELECT flag_type AS type, severity, detail, page FROM security_flags WHERE application_id = ? ORDER BY id');

  return {
    // The caller holds the transaction, so flags and the routing decision are saved together.
    Replace(applicationId, findings) {
      remove.run(applicationId);
      for (const item of findings || []) insert.run(applicationId, item.type, item.severity, String(item.detail).slice(0, 200), item.page ?? null);
    },
    List(applicationId) { return list.all(applicationId).map((row) => Object.assign({}, row)); },
  };
}

module.exports = { CreateSecurityFlagStore };
