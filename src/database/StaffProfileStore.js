'use strict';

// I keep the SQL for staff profiles here. A person without a row is normal: they simply have no phone, bio or
// photo yet. photo_path holds only the file name, so moving the data folder never breaks it.
const { CheckTableIsCurrent } = require('./SchemaHelpers');

// I create the table on first run and return the operations on it.
function CreateStaffProfileStore(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS staff_profiles (' +
    ' user_id INTEGER PRIMARY KEY REFERENCES users(id),' +
    " phone TEXT NOT NULL DEFAULT ''," +
    " bio TEXT NOT NULL DEFAULT ''," +
    ' photo_path TEXT,' +
    ' updated_at TEXT NOT NULL' +
    ');'
  );
  CheckTableIsCurrent(db, 'staff_profiles', 'photo_path');

  const statements = {
    find: db.prepare('SELECT phone, bio, photo_path AS photoPath, updated_at AS updatedAt FROM staff_profiles WHERE user_id = ?'),
    findAccount: db.prepare(
      'SELECT u.username, u.display_name AS displayName, u.email, u.role, u.seniority, jr.name AS jobRole' +
      ' FROM users u LEFT JOIN job_roles jr ON jr.id = u.job_role_id WHERE u.id = ?'
    ),
    saveDetails: db.prepare(
      "INSERT INTO staff_profiles (user_id, phone, bio, updated_at) VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))" +
      ' ON CONFLICT (user_id) DO UPDATE SET phone = excluded.phone, bio = excluded.bio, updated_at = excluded.updated_at'
    ),
    savePhoto: db.prepare(
      "INSERT INTO staff_profiles (user_id, photo_path, updated_at) VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))" +
      ' ON CONFLICT (user_id) DO UPDATE SET photo_path = excluded.photo_path, updated_at = excluded.updated_at'
    ),
  };

  // I copy SQLite's row object into an ordinary one.
  function ConvertRowToObject(row) {
    return row ? Object.assign({}, row) : undefined;
  }

  return {
    // I find one person's profile row, or undefined when they have none.
    FindProfileByUserId(userId) {
      return ConvertRowToObject(statements.find.get(userId));
    },

    // I read the account details the profile page shows but nobody can edit there.
    FindAccountDetails(userId) {
      return ConvertRowToObject(statements.findAccount.get(userId));
    },

    // I save the phone number and bio, leaving any photo alone.
    SaveDetails(userId, phone, bio) {
      statements.saveDetails.run(userId, phone, bio);
    },

    // I point the profile at a new photo file (or none) and hand back the old name, so it can be deleted. Both
    // steps run without a pause, so two uploads cannot read the same old name.
    ReplacePhoto(userId, fileName) {
      const previous = statements.find.get(userId);
      statements.savePhoto.run(userId, fileName);
      return previous ? previous.photoPath : null;
    },
  };
}

module.exports = { CreateStaffProfileStore };
