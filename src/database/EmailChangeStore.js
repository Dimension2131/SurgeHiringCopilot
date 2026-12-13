'use strict';

// I keep the SQL for changing a candidate's name and email here. A new email address waits in its own table until
// the person confirms it, so the address on the account never changes before then. I store only a hash of the link.
const { RunInTransaction } = require('./Transactions');
const { Roles } = require('../config/Roles');

// I create the table on first run and return the operations on it.
function CreateEmailChangeStore(db) {
  // One row per person, so asking again replaces the earlier request. auth_version remembers which password the
  // request was made under, so a later password change or reset cancels it.
  db.exec(
    'CREATE TABLE IF NOT EXISTS pending_email_changes (' +
    ' user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,' +
    ' new_email TEXT NOT NULL,' +
    ' token_hash TEXT NOT NULL UNIQUE,' +
    ' expires_at TEXT NOT NULL,' +
    ' auth_version INTEGER NOT NULL' +
    ');'
  );

  // A request counts only while it has not expired, the account is an active candidate and no password has changed.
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
    // Switching the address also ends other sessions and kills any reset or verification link sent to the old one.
    switchEmail: db.prepare(
      'UPDATE users SET email = ?, email_verified = 1, auth_version = auth_version + 1,' +
      ' verification_token_hash = NULL, verification_expires_at = NULL,' +
      ' password_reset_token_hash = NULL, password_reset_expires_at = NULL WHERE id = ?'
    ),
    findAuthVersion: db.prepare('SELECT auth_version AS authVersion FROM users WHERE id = ?'),
    rename: db.prepare('UPDATE users SET display_name = ? WHERE id = ? AND role = ?'),
  };

  // I copy SQLite's row object into an ordinary one.
  function ConvertRowToObject(row) {
    return row ? Object.assign({}, row) : undefined;
  }

  // I say whether some other account already has this address.
  function IsEmailUsedByAnother(email, userId) {
    return Boolean(statements.findOtherOwner.get(email, userId));
  }

  return {
    IsEmailUsedByAnother,

    // I save a request, replacing any earlier one from the same person.
    SavePendingChange({ userId, newEmail, tokenHash, expiresAt, authVersion }) {
      statements.save.run(userId, newEmail, tokenHash, expiresAt, authVersion);
    },

    // I find the person's waiting request, if it can still be confirmed.
    FindPendingChangeForUser(userId, now) {
      return ConvertRowToObject(statements.findByUser.get(now, userId));
    },

    // I drop a request, for example when its email could not be sent.
    DeletePendingChange(userId) {
      statements.remove.run(userId);
    },

    // I check the link and switch the address as one unit, so a link can only ever work once.
    ApplyPendingChange(tokenHash, now) {
      return RunInTransaction(db, () => {
        const change = ConvertRowToObject(statements.findByToken.get(now, tokenHash));
        // Somebody else may have taken the address since the request was made.
        if (!change || IsEmailUsedByAnother(change.newEmail, change.userId)) return { ok: false };
        statements.switchEmail.run(change.newEmail, change.userId);
        statements.remove.run(change.userId);
        return { ok: true, change, authVersion: statements.findAuthVersion.get(change.userId).authVersion };
      });
    },

    // I change a candidate's shown name. Applications already sent keep their own copy.
    RenameCandidate(userId, displayName) {
      statements.rename.run(displayName, userId, Roles.CANDIDATE);
    },
  };
}

module.exports = { CreateEmailChangeStore };
