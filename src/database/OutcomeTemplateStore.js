'use strict';


const { AddColumnIfMissing } = require('./SchemaHelpers');

function ConvertRowToTemplate(row) {
  if (!row) return undefined;
  return {
    id: row.id, name: row.name, kind: row.kind || 'GENERAL', subject: row.subject, body: row.body,
    createdBy: row.createdBy, createdAt: row.createdAt, updatedBy: row.updatedBy, updatedAt: row.updatedAt,
  };
}

function IsDuplicateNameError(error) {
  return Boolean(error) && /UNIQUE constraint failed: outcome_message_templates\.name/.test(String(error.message));
}

function CreateOutcomeTemplateStore(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS outcome_message_templates (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' name TEXT NOT NULL UNIQUE COLLATE NOCASE,' +
    ' subject TEXT NOT NULL,' +
    ' body TEXT NOT NULL,' +
    ' created_by INTEGER REFERENCES users(id),' +
    ' updated_by INTEGER REFERENCES users(id),' +
    " created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))," +
    " updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))" +
    ');'
  );

  AddColumnIfMissing(db, 'outcome_message_templates', 'kind', "TEXT NOT NULL DEFAULT 'GENERAL'");

  const Now = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
  const Columns = 'id, name, kind, subject, body, created_by AS createdBy, created_at AS createdAt, updated_by AS updatedBy, updated_at AS updatedAt';
  const statements = {
    list: db.prepare('SELECT ' + Columns + ' FROM outcome_message_templates ORDER BY name COLLATE NOCASE, id'),
    find: db.prepare('SELECT ' + Columns + ' FROM outcome_message_templates WHERE id = ?'),
    insert: db.prepare('INSERT INTO outcome_message_templates (name, kind, subject, body, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?)'),
    update: db.prepare('UPDATE outcome_message_templates SET name = ?, kind = ?, subject = ?, body = ?, updated_by = ?, updated_at = ' + Now + ' WHERE id = ?'),
    remove: db.prepare('DELETE FROM outcome_message_templates WHERE id = ?'),
  };

  return {
    ListTemplates() {
      return statements.list.all().map(ConvertRowToTemplate);
    },

    FindById(id) {
      return ConvertRowToTemplate(statements.find.get(id));
    },

    CreateTemplate({ name, kind = 'GENERAL', subject, body }, userId) {
      try {
        const result = statements.insert.run(name, kind, subject, body, userId, userId);
        return { ok: true, id: Number(result.lastInsertRowid) };
      } catch (error) {
        if (IsDuplicateNameError(error)) return { ok: false, reason: 'duplicate' };
        throw error;
      }
    },

    UpdateTemplate(id, { name, kind = 'GENERAL', subject, body }, userId) {
      try {
        const result = statements.update.run(name, kind, subject, body, userId, id);
        return Number(result.changes) === 1 ? { ok: true } : { ok: false, reason: 'missing' };
      } catch (error) {
        if (IsDuplicateNameError(error)) return { ok: false, reason: 'duplicate' };
        throw error;
      }
    },

    DeleteTemplate(id) {
      return Number(statements.remove.run(id).changes) === 1;
    },
  };
}

module.exports = { CreateOutcomeTemplateStore };
