'use strict';

// I keep the SQL for the outcome message templates here. A template is a saved subject and message that HR can copy
// into an outcome draft. It is only ever text to copy: nothing here sends anything or touches a draft. Every value goes
// in as a bound parameter.

// I copy a database row into the shape the service uses.
function ConvertRowToTemplate(row) {
  if (!row) return undefined;
  return {
    id: row.id, name: row.name, subject: row.subject, body: row.body,
    createdBy: row.createdBy, createdAt: row.createdAt, updatedBy: row.updatedBy, updatedAt: row.updatedAt,
  };
}

// I say whether SQLite refused a write because the name is already used. Names are unique ignoring letter case.
function IsDuplicateNameError(error) {
  return Boolean(error) && /UNIQUE constraint failed: outcome_message_templates\.name/.test(String(error.message));
}

// I create the table on first run and return the operations on it.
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

  const Now = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
  const Columns = 'id, name, subject, body, created_by AS createdBy, created_at AS createdAt, updated_by AS updatedBy, updated_at AS updatedAt';
  const statements = {
    list: db.prepare('SELECT ' + Columns + ' FROM outcome_message_templates ORDER BY name COLLATE NOCASE, id'),
    find: db.prepare('SELECT ' + Columns + ' FROM outcome_message_templates WHERE id = ?'),
    insert: db.prepare('INSERT INTO outcome_message_templates (name, subject, body, created_by, updated_by) VALUES (?, ?, ?, ?, ?)'),
    update: db.prepare('UPDATE outcome_message_templates SET name = ?, subject = ?, body = ?, updated_by = ?, updated_at = ' + Now + ' WHERE id = ?'),
    remove: db.prepare('DELETE FROM outcome_message_templates WHERE id = ?'),
  };

  return {
    // I list every template, by name.
    ListTemplates() {
      return statements.list.all().map(ConvertRowToTemplate);
    },

    // I find one template by id.
    FindById(id) {
      return ConvertRowToTemplate(statements.find.get(id));
    },

    // I save a new template. If the name is taken I answer { ok: false, reason: 'duplicate' } rather than throwing.
    CreateTemplate({ name, subject, body }, userId) {
      try {
        const result = statements.insert.run(name, subject, body, userId, userId);
        return { ok: true, id: Number(result.lastInsertRowid) };
      } catch (error) {
        if (IsDuplicateNameError(error)) return { ok: false, reason: 'duplicate' };
        throw error;
      }
    },

    // I change a template. The answer says if the name is taken by another template or the template is gone.
    UpdateTemplate(id, { name, subject, body }, userId) {
      try {
        const result = statements.update.run(name, subject, body, userId, id);
        return Number(result.changes) === 1 ? { ok: true } : { ok: false, reason: 'missing' };
      } catch (error) {
        if (IsDuplicateNameError(error)) return { ok: false, reason: 'duplicate' };
        throw error;
      }
    },

    // I delete a template. Drafts that were filled from it keep their text, because they only ever held a copy.
    DeleteTemplate(id) {
      return Number(statements.remove.run(id).changes) === 1;
    },
  };
}

module.exports = { CreateOutcomeTemplateStore };
