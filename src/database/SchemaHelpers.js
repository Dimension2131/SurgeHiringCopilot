'use strict';


function ToSqlList(values) {
  return values.map((value) => "'" + value + "'").join(', ');
}

function ColumnExists(db, tableName, columnName) {
  return db.prepare('PRAGMA table_info(' + tableName + ')').all().some((column) => column.name === columnName);
}

function AddColumnIfMissing(db, tableName, columnName, definition) {
  if (!ColumnExists(db, tableName, columnName)) {
    db.exec('ALTER TABLE ' + tableName + ' ADD COLUMN ' + columnName + ' ' + definition);
  }
}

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
