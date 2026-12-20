'use strict';

const { RunInTransaction } = require('./Transactions');
const { Roles } = require('../config/Roles');

function CreateEmailChangeStore(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS pending_email_changes (' +
    ' user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,' +
    ' new_email TEXT NOT NULL,' +
    ' token_hash TEXT NOT NULL UNIQUE,' +
    ' expires_at TEXT NOT NULL,' +
    ' auth_version INTEGER NOT NULL' +
    ');'
  );

  const LiveRequest = ' FROM pending_email_changes p JOIN users u ON u.id = p.user_id' +
    " WHERE u.is_active = 1 AND u.role = '" + Roles.CANDIDATE + "' AND u.auth_version = p.auth_version AND p.expires_at > ?";
  const RequestColumns = 'SELECT u.id AS userId, u.username, u.email AS oldEmail, u.email_verified AS isOldEmailVerified, p.new_email AS newEmail';

  const statements = {
    save: db.prepare(
      'INSERT INTO pending_email_changes (user_id, new_email, token_hash, expires_at, auth_version) VALUES (?, ?, ?, ?, ?)' +
      ' ON CONFLICT (user_id) DO UPDATE SET new_email = excluded.new_email, token_hash = excluded.token_hash,' +
      ' expires_at = excluded.expires_at, auth_version = excluded.auth_version'
    ),
    findByToken: db.prepare(RequestColumns + LiveRequest + ' AND p.token_hash = ?'),
    findByUser: db.prepare(RequestColumns + LiveRequest + ' AND p.user_id = ?'),
    remove: db.prepare('DELETE FROM pending_email_changes WHERE user_id = ?'),
    findOtherOwner: db.prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE AND id <> ?'),
    switchEmail: db.prepare(
      'UPDATE users SET email = ?, email_verified = 1, auth_version = auth_version + 1,' +
      ' verification_token_hash = NULL, verification_expires_at = NULL,' +
      ' password_reset_token_hash = NULL, password_reset_expires_at = NULL WHERE id = ?'
    ),
    findAuthVersion: db.prepare('SELECT auth_version AS authVersion FROM users WHERE id = ?'),
    rename: db.prepare('UPDATE users SET display_name = ? WHERE id = ? AND role = ?'),
  };

  function ConvertRowToObject(row) {
    return row ? Object.assign({}, row) : undefined;
  }

  function IsEmailUsedByAnother(email, userId) {
    return Boolean(statements.findOtherOwner.get(email, userId));
  }

  return {
    IsEmailUsedByAnother,

    SavePendingChange({ userId, newEmail, tokenHash, expiresAt, authVersion }) {
      statements.save.run(userId, newEmail, tokenHash, expiresAt, authVersion);
    },

    FindPendingChangeForUser(userId, now) {
      return ConvertRowToObject(statements.findByUser.get(now, userId));
    },

    DeletePendingChange(userId) {
      statements.remove.run(userId);
    },

    ApplyPendingChange(tokenHash, now) {
      return RunInTransaction(db, () => {
        const change = ConvertRowToObject(statements.findByToken.get(now, tokenHash));
        if (!change || IsEmailUsedByAnother(change.newEmail, change.userId)) return { ok: false };
        statements.switchEmail.run(change.newEmail, change.userId);
        statements.remove.run(change.userId);
        return { ok: true, change, authVersion: statements.findAuthVersion.get(change.userId).authVersion };
      });
    },

    RenameCandidate(userId, displayName) {
      statements.rename.run(displayName, userId, Roles.CANDIDATE);
    },
  };
}

module.exports = { CreateEmailChangeStore };
