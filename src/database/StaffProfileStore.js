'use strict';

const { CheckTableIsCurrent } = require('./SchemaHelpers');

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

  function ConvertRowToObject(row) {
    return row ? Object.assign({}, row) : undefined;
  }

  return {
    FindProfileByUserId(userId) {
      return ConvertRowToObject(statements.find.get(userId));
    },

    FindAccountDetails(userId) {
      return ConvertRowToObject(statements.findAccount.get(userId));
    },

    SaveDetails(userId, phone, bio) {
      statements.saveDetails.run(userId, phone, bio);
    },

    ReplacePhoto(userId, fileName) {
      const previous = statements.find.get(userId);
      statements.savePhoto.run(userId, fileName);
      return previous ? previous.photoPath : null;
    },
  };
}

module.exports = { CreateStaffProfileStore };
