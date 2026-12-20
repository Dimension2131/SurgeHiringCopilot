'use strict';

const { FixedRejectionMessage } = require('../config/OutcomeMessageRules');

function ConvertRowToTemplate(row) {
  if (!row) return undefined;
  return {
    subject: row.subject,
    body: row.body,
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt,
  };
}

function CreateScreeningRejectionTemplateStore(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS screening_rejection_message_template (' +
    ' id INTEGER PRIMARY KEY CHECK (id = 1),' +
    ' subject TEXT NOT NULL,' +
    ' body TEXT NOT NULL,' +
    ' updated_by INTEGER REFERENCES users(id),' +
    " updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))" +
    ');'
  );

  db.prepare('INSERT OR IGNORE INTO screening_rejection_message_template (id, subject, body) VALUES (1, ?, ?)')
    .run(FixedRejectionMessage.SUBJECT, FixedRejectionMessage.BODY);

  const Now = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
  const find = db.prepare(
    'SELECT subject, body, updated_by AS updatedBy, updated_at AS updatedAt FROM screening_rejection_message_template WHERE id = 1'
  );
  const update = db.prepare(
    'UPDATE screening_rejection_message_template SET subject = ?, body = ?, updated_by = ?, updated_at = ' + Now + ' WHERE id = 1'
  );

  return {
    GetTemplate() {
      return ConvertRowToTemplate(find.get());
    },

    SaveTemplate({ subject, body }, userId) {
      return Number(update.run(subject, body, userId).changes) === 1;
    },
  };
}

module.exports = { CreateScreeningRejectionTemplateStore };
