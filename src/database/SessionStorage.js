'use strict';

// I keep the sign-in sessions in the same SQLite file as everything else, so a restart of the server no
// longer signs everyone out (the default express-session store keeps sessions in memory and loses them all
// every time the process restarts, which "node --watch" does each time a server file is saved).
// Like the other stores, all the SQL lives here; the express-session adapter is in http/SqliteSessionStore.js.
function CreateSessionStorage(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS sessions (' +
    ' sid TEXT PRIMARY KEY,' +
    ' data TEXT NOT NULL,' +
    ' expires_at INTEGER NOT NULL' +
    ');'
  );
  db.exec('CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);');

  const statements = {
    get: db.prepare('SELECT data FROM sessions WHERE sid = ? AND expires_at > ?'),
    set: db.prepare('INSERT INTO sessions (sid, data, expires_at) VALUES (?, ?, ?) ON CONFLICT(sid) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at'),
    // A "touch" only slides the expiry forward. I skip the write when the stored expiry is already within
    // the given margin of the new one, so a busy page does not cause a database write on every request.
    touch: db.prepare('UPDATE sessions SET expires_at = ? WHERE sid = ? AND expires_at < ?'),
    destroy: db.prepare('DELETE FROM sessions WHERE sid = ?'),
    deleteExpired: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
  };

  return {
    // I return the saved session text, or undefined when it is missing or has expired.
    Get(sid, now) {
      const row = statements.get.get(sid, now);
      return row ? row.data : undefined;
    },
    Save(sid, data, expiresAt) { statements.set.run(sid, data, expiresAt); },
    Touch(sid, expiresAt, marginMs) { statements.touch.run(expiresAt, sid, expiresAt - marginMs); },
    Destroy(sid) { statements.destroy.run(sid); },
    // I delete every session that has expired and say how many went.
    DeleteExpired(now) { return Number(statements.deleteExpired.run(now).changes); },
  };
}

module.exports = { CreateSessionStorage };
