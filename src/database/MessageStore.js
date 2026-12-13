'use strict';

// I keep the SQL for in-app messages here. A message is a short note for one signed-in person. It is the
// record of what was said; an email copy, when one is sent, is only a copy.
const MessageLimits = Object.freeze({ LIST_MAX_ROWS: 50 });

// I create the table on first run and return the operations on it.
function CreateMessageStore(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS messages (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,' +
    ' subject TEXT NOT NULL,' +
    ' body TEXT NOT NULL,' +
    " created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))" +
    ');' +
    'CREATE INDEX IF NOT EXISTS idx_messages_user ON messages(user_id, id DESC);'
  );

  const statements = {
    insert: db.prepare('INSERT INTO messages (user_id, subject, body) VALUES (?, ?, ?)'),
    listForUser: db.prepare('SELECT id, subject, body, created_at AS createdAt FROM messages WHERE user_id = ? ORDER BY id DESC LIMIT ?'),
    findRecipient: db.prepare('SELECT username, email FROM users WHERE id = ? AND is_active = 1'),
  };

  return {
    // I save one message for one person.
    InsertMessage(userId, subject, body) {
      return Number(statements.insert.run(userId, subject, body).lastInsertRowid);
    },

    // I list a person's newest messages first.
    ListMessagesForUser(userId) {
      return statements.listForUser.all(userId, MessageLimits.LIST_MAX_ROWS).map((row) => Object.assign({}, row));
    },

    // I find where an email copy should go. I return undefined if the account is gone or switched off.
    FindRecipient(userId) {
      const row = statements.findRecipient.get(userId);
      return row ? Object.assign({}, row) : undefined;
    },
  };
}

module.exports = { CreateMessageStore };
