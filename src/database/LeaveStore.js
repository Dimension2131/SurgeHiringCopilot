'use strict';

// I keep the SQL for staff leave here: one row for each whole day a person is away.
const { RunInTransaction } = require('./Transactions');

// I create the table on first run and return the operations on it.
function CreateLeaveStore(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS leave_days (' +
    ' user_id INTEGER NOT NULL REFERENCES users(id),' +
    ' leave_date TEXT NOT NULL,' +
    ' PRIMARY KEY (user_id, leave_date)' +
    ');'
  );

  const statements = {
    count: db.prepare('SELECT COUNT(*) AS total FROM leave_days'),
    insert: db.prepare('INSERT OR IGNORE INTO leave_days (user_id, leave_date) VALUES (?, ?)'),
    listFrom: db.prepare('SELECT user_id AS userId, leave_date AS leaveDate FROM leave_days WHERE leave_date >= ? ORDER BY leave_date, user_id'),
  };

  return {
    // I list everyone's leave from a date onwards.
    ListLeaveDaysFrom(fromDate) {
      return statements.listFrom.all(fromDate).map((row) => Object.assign({}, row));
    },

    // I add demo leave only while the table is empty, so a restart never adds more.
    SeedLeaveIfEmpty(userId, leaveDates) {
      RunInTransaction(db, () => {
        if (Number(statements.count.get().total) > 0) return;
        leaveDates.forEach((leaveDate) => statements.insert.run(userId, leaveDate));
      });
    },
  };
}

module.exports = { CreateLeaveStore };
