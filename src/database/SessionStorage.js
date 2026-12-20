'use strict';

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
    touch: db.prepare('UPDATE sessions SET expires_at = ? WHERE sid = ? AND expires_at < ?'),
    destroy: db.prepare('DELETE FROM sessions WHERE sid = ?'),
    deleteExpired: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
  };

  return {
    Get(sid, now) {
      const row = statements.get.get(sid, now);
      return row ? row.data : undefined;
    },
    Save(sid, data, expiresAt) { statements.set.run(sid, data, expiresAt); },
    Touch(sid, expiresAt, marginMs) { statements.touch.run(expiresAt, sid, expiresAt - marginMs); },
    Destroy(sid) { statements.destroy.run(sid); },
    DeleteExpired(now) { return Number(statements.deleteExpired.run(now).changes); },
  };
}

module.exports = { CreateSessionStorage };
