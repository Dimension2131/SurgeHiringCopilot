'use strict';

// I keep the made-up busy time of staff here, so the demo has calendars to work around.
const { RunInTransaction } = require('./Transactions');
const { DoTimeRangesOverlap } = require('../util/TimeRanges');

const SeededBlockStartHours = 7; // I start blocks at 09:00 to 15:00, so even a long one ends by 17:00.
const FirstWorkingHour = 9;

// I build one person's block for one day, or nothing. The same person and day always give the same answer.
function BuildSeededBlock(userId, dayIndex) {
  if ((userId + dayIndex) % 3 === 0) return null;
  const startHour = FirstWorkingHour + ((userId * 3 + dayIndex * 5) % SeededBlockStartHours);
  return { startTime: String(startHour).padStart(2, '0') + ':00', durationMinutes: (userId + dayIndex) % 4 === 0 ? 120 : 60 };
}

// I create the table on first run and return the operations on it.
function CreateBusyBlockStore(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS busy_blocks (' +
    ' user_id INTEGER NOT NULL REFERENCES users(id),' +
    ' busy_date TEXT NOT NULL,' +
    ' start_time TEXT NOT NULL,' +
    ' duration_minutes INTEGER NOT NULL,' +
    ' PRIMARY KEY (user_id, busy_date, start_time)' +
    ');'
  );

  return {
    // I list blocks from a date onwards, shaped like bookings so the same overlap rule reads both.
    ListBusyBlocksFrom(fromDate) {
      return db.prepare('SELECT user_id AS interviewerId, busy_date AS interviewDate, start_time AS startTime,' +
        ' duration_minutes AS durationMinutes FROM busy_blocks WHERE busy_date >= ?').all(fromDate).map((row) => Object.assign({}, row));
    },

    // I list one person's own blocks from a date onwards, earliest first, for their availability page.
    ListBusyBlocksForUser(userId, fromDate) {
      return db.prepare('SELECT busy_date AS busyDate, start_time AS startTime, duration_minutes AS durationMinutes FROM busy_blocks' +
        ' WHERE user_id = ? AND busy_date >= ? ORDER BY busy_date, start_time').all(userId, fromDate).map((row) => Object.assign({}, row));
    },

    // I add one block unless it overlaps another block of the same person that day. The check and the insert run as one
    // unit, because the table key only stops two blocks that start at exactly the same time.
    AddBusyBlockIfFree(userId, busyDate, startTime, durationMinutes) {
      return RunInTransaction(db, () => {
        const sameDay = db.prepare('SELECT start_time AS startTime, duration_minutes AS durationMinutes FROM busy_blocks WHERE user_id = ? AND busy_date = ?').all(userId, busyDate);
        if (sameDay.some((existing) => DoTimeRangesOverlap(existing, { startTime, durationMinutes }))) return { ok: false, isOverlapping: true };
        db.prepare('INSERT INTO busy_blocks (user_id, busy_date, start_time, duration_minutes) VALUES (?, ?, ?, ?)').run(userId, busyDate, startTime, durationMinutes);
        return { ok: true };
      });
    },

    // I remove one of a person's own blocks and say whether there was one to remove.
    DeleteBusyBlock(userId, busyDate, startTime) {
      return db.prepare('DELETE FROM busy_blocks WHERE user_id = ? AND busy_date = ? AND start_time = ?').run(userId, busyDate, startTime).changes > 0;
    },

    // I add demo blocks for every active staff member with a job role, only when none are left from today on.
    SeedBusyBlocksIfNone(todayDate, workingDates) {
      RunInTransaction(db, () => {
        if (db.prepare('SELECT 1 FROM busy_blocks WHERE busy_date >= ? LIMIT 1').get(todayDate)) return;
        const insert = db.prepare('INSERT OR IGNORE INTO busy_blocks (user_id, busy_date, start_time, duration_minutes) VALUES (?, ?, ?, ?)');
        const staff = db.prepare('SELECT id FROM users WHERE is_active = 1 AND job_role_id IS NOT NULL').all();
        staff.forEach(({ id }) => workingDates.forEach((date, dayIndex) => {
          const block = BuildSeededBlock(Number(id), dayIndex);
          if (block) insert.run(id, date, block.startTime, block.durationMinutes);
        }));
      });
    },
  };
}

module.exports = { CreateBusyBlockStore };
