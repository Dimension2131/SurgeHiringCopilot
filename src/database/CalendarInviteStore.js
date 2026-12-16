'use strict';

// I remember who was sent a calendar invite, so that a cancellation goes only to those people and carries the same id.
function CreateCalendarInviteStore(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS calendar_invites (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,' +
    ' application_id INTEGER NOT NULL,' +
    ' phase_position INTEGER NOT NULL,' +
    ' uid TEXT NOT NULL UNIQUE,' +
    ' summary TEXT NOT NULL,' +
    ' interview_date TEXT NOT NULL,' +
    ' start_time TEXT NOT NULL,' +
    ' duration_minutes INTEGER NOT NULL,' +
    ' is_cancelled INTEGER NOT NULL DEFAULT 0' +
    ');' +
    'CREATE INDEX IF NOT EXISTS idx_calendar_invites_phase ON calendar_invites(application_id, phase_position, user_id);'
  );

  const columns = 'id, uid, summary, interview_date AS interviewDate, start_time AS startTime, duration_minutes AS durationMinutes, is_cancelled AS isCancelled';
  const statements = {
    insert: db.prepare('INSERT INTO calendar_invites (user_id, application_id, phase_position, uid, summary, interview_date, start_time, duration_minutes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    list: db.prepare('SELECT ' + columns + ' FROM calendar_invites WHERE user_id = ? AND application_id = ? AND phase_position = ? ORDER BY id'),
    close: db.prepare('UPDATE calendar_invites SET is_cancelled = 1 WHERE id = ?'),
  };

  return {
    // I save one sent invite.
    InsertInvite(invite) {
      statements.insert.run(invite.userId, invite.applicationId, invite.phasePosition, invite.uid, invite.summary,
        invite.interviewDate, invite.startTime, invite.durationMinutes);
    },

    // I list every invite one person has had for one application phase, oldest first.
    ListInvites(userId, applicationId, phasePosition) {
      return statements.list.all(userId, applicationId, phasePosition).map((row) => Object.assign({}, row));
    },

    // I mark one invite as no longer in force.
    CloseInvite(inviteId) {
      statements.close.run(inviteId);
    },
  };
}

module.exports = { CreateCalendarInviteStore };
