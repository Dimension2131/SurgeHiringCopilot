'use strict';

// These are small helpers for keeping the database tables in step with the code. SQLite's "CREATE TABLE IF
// NOT EXISTS" never changes a table that already exists, so when a table gains a column I need to handle
// that myself.

// I turn a list of allowed values into the text of an SQL list, like 'A', 'B', 'C'. It only ever receives
// my own constants, never a request, so it is safe to build into a table definition.
function ToSqlList(values) {
  return values.map((value) => "'" + value + "'").join(', ');
}

// I check whether a table already has a column with the given name.
function ColumnExists(db, tableName, columnName) {
  return db.prepare('PRAGMA table_info(' + tableName + ')').all().some((column) => column.name === columnName);
}

// I add a column to an existing table, but only if it is not there yet, so running it on every start is
// safe. I use it for tables that hold accounts (like users), where deleting the table to rebuild it is not
// an option. The table, column and definition are always fixed text from my own code, never from a request.
function AddColumnIfMissing(db, tableName, columnName, definition) {
  if (!ColumnExists(db, tableName, columnName)) {
    db.exec('ALTER TABLE ' + tableName + ' ADD COLUMN ' + columnName + ' ' + definition);
  }
}

// I stop the app with a clear instruction when a table was created by an older version of the code and is
// missing a column the code now needs. Otherwise every save would fail with a confusing database error. I
// only use it for tables that hold no accounts, where resetting them is cheap.
function CheckTableIsCurrent(db, tableName, requiredColumn) {
  if (!ColumnExists(db, tableName, requiredColumn)) {
    throw new Error(
      'The "' + tableName + '" table was created by an older version of the app. Stop the app and run the ' +
      '"resetting the hiring request tables" command from the README, then start it again. ' +
      '(This deletes saved hiring requests and the interview templates only; accounts are kept.)'
    );
  }
}

module.exports = { ToSqlList, ColumnExists, AddColumnIfMissing, CheckTableIsCurrent };
