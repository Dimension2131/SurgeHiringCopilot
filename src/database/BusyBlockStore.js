'use strict';

const { RunInTransaction } = require('./Transactions');
const { DoTimeRangesOverlap } = require('../util/TimeRanges');

const SeededBlockStartHours = 7; 
const FirstWorkingHour = 9;

function BuildSeededBlock(userId, dayIndex) {
  if ((userId + dayIndex) % 3 === 0) return null;
  const startHour = FirstWorkingHour + ((userId * 3 + dayIndex * 5) % SeededBlockStartHours);
  return { startTime: String(startHour).padStart(2, '0') + ':00', durationMinutes: (userId + dayIndex) % 4 === 0 ? 120 : 60 };
}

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
    ListBusyBlocksFrom(fromDate) {
      return db.prepare('SELECT user_id AS interviewerId, busy_date AS interviewDate, start_time AS startTime,' +
        ' duration_minutes AS durationMinutes FROM busy_blocks WHERE busy_date >= ?').all(fromDate).map((row) => Object.assign({}, row));
    },

    ListBusyBlocksForUser(userId, fromDate) {
      return db.prepare('SELECT busy_date AS busyDate, start_time AS startTime, duration_minutes AS durationMinutes FROM busy_blocks' +
        ' WHERE user_id = ? AND busy_date >= ? ORDER BY busy_date, start_time').all(userId, fromDate).map((row) => Object.assign({}, row));
    },

    AddBusyBlockIfFree(userId, busyDate, startTime, durationMinutes) {
      return RunInTransaction(db, () => {
        const sameDay = db.prepare('SELECT start_time AS startTime, duration_minutes AS durationMinutes FROM busy_blocks WHERE user_id = ? AND busy_date = ?').all(userId, busyDate);
        if (sameDay.some((existing) => DoTimeRangesOverlap(existing, { startTime, durationMinutes }))) return { ok: false, isOverlapping: true };
        db.prepare('INSERT INTO busy_blocks (user_id, busy_date, start_time, duration_minutes) VALUES (?, ?, ?, ?)').run(userId, busyDate, startTime, durationMinutes);
        return { ok: true };
      });
    },

    DeleteBusyBlock(userId, busyDate, startTime) {
      return db.prepare('DELETE FROM busy_blocks WHERE user_id = ? AND busy_date = ? AND start_time = ?').run(userId, busyDate, startTime).changes > 0;
    },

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
