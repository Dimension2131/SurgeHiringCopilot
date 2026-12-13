'use strict';

// I keep the SQL for holidays and for the kinds of holiday that block interviews. Every value goes in
// through a bound ? parameter, like the other stores.
const { HolidayTypes, DefaultBlockingHolidayTypes } = require('../config/HolidayRules');
const { DefaultHolidays } = require('../config/DefaultHolidays');
const { ToSqlList } = require('./SchemaHelpers');
const { RunInTransaction } = require('./Transactions');

// I create both tables the first time the app runs. A date appears once, with a yes/no column per kind.
function CreateHolidayTables(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS holidays (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' holiday_date TEXT NOT NULL UNIQUE,' +
    ' name TEXT NOT NULL,' +
    ' is_public INTEGER NOT NULL DEFAULT 0,' +
    ' is_bank INTEGER NOT NULL DEFAULT 0,' +
    ' is_mercantile INTEGER NOT NULL DEFAULT 0,' +
    ' is_poya INTEGER NOT NULL DEFAULT 0,' +
    ' CHECK (is_public + is_bank + is_mercantile + is_poya > 0)' +
    ');' +
    'CREATE TABLE IF NOT EXISTS holiday_blocking_types (' +
    ' holiday_type TEXT PRIMARY KEY CHECK (holiday_type IN (' + ToSqlList(Object.values(HolidayTypes)) + '))' +
    ');'
  );
}

// I turn a database row into the shape the rest of the app uses, with the kinds as a list.
function ConvertRowToHoliday(row) {
  if (!row) return undefined;
  const holidayTypes = [];
  if (row.is_public) holidayTypes.push(HolidayTypes.PUBLIC);
  if (row.is_bank) holidayTypes.push(HolidayTypes.BANK);
  if (row.is_mercantile) holidayTypes.push(HolidayTypes.MERCANTILE);
  if (row.is_poya) holidayTypes.push(HolidayTypes.POYA);
  return { id: row.id, holidayDate: row.holiday_date, name: row.name, holidayTypes };
}

// I turn a list of kinds into the four 1/0 values, in the same order as the columns.
function ConvertTypesToColumnValues(holidayTypes) {
  return [HolidayTypes.PUBLIC, HolidayTypes.BANK, HolidayTypes.MERCANTILE, HolidayTypes.POYA]
    .map((holidayType) => (holidayTypes.includes(holidayType) ? 1 : 0));
}

// Two seeded names differed between the years. I correct them once, matching both date and old name, so a row the
// IT admin has renamed is never touched. SQLite's user_version records that it has been done.
const HolidayRenameVersion = 1;
const HolidayRenames = [
  ['2026-02-15', 'Mahasivarathri Day', 'Maha Shivarathri Day'],
  ['2027-02-04', 'Independence Day', 'National Day'],
];

// I apply the renames to a database that has not had them yet.
function RenameSeededHolidays(db) {
  if (Number(db.prepare('PRAGMA user_version').get().user_version) >= HolidayRenameVersion) return;
  const rename = db.prepare('UPDATE holidays SET name = ? WHERE holiday_date = ? AND name = ?');
  RunInTransaction(db, () => {
    HolidayRenames.forEach(([holidayDate, oldName, newName]) => rename.run(newName, holidayDate, oldName));
    db.exec('PRAGMA user_version = ' + HolidayRenameVersion);
  });
}

// I create the tables, add the starting data only when a table is empty, and return the operations.
function CreateHolidayStore(db) {
  CreateHolidayTables(db);
  RenameSeededHolidays(db);

  const statements = {
    countHolidays: db.prepare('SELECT COUNT(*) AS total FROM holidays'),
    list: db.prepare('SELECT * FROM holidays ORDER BY holiday_date'),
    findById: db.prepare('SELECT * FROM holidays WHERE id = ?'),
    findByDate: db.prepare('SELECT * FROM holidays WHERE holiday_date = ?'),
    insert: db.prepare('INSERT INTO holidays (holiday_date, name, is_public, is_bank, is_mercantile, is_poya) VALUES (?, ?, ?, ?, ?, ?)'),
    update: db.prepare('UPDATE holidays SET holiday_date = ?, name = ?, is_public = ?, is_bank = ?, is_mercantile = ?, is_poya = ? WHERE id = ?'),
    remove: db.prepare('DELETE FROM holidays WHERE id = ?'),
    listBlockingTypes: db.prepare('SELECT holiday_type AS holidayType FROM holiday_blocking_types'),
    clearBlockingTypes: db.prepare('DELETE FROM holiday_blocking_types'),
    insertBlockingType: db.prepare('INSERT INTO holiday_blocking_types (holiday_type) VALUES (?)'),
  };

  // I seed inside one transaction, so a crash can never leave half a year of holidays behind.
  RunInTransaction(db, () => {
    if (Number(statements.countHolidays.get().total) === 0) {
      DefaultHolidays.forEach(([holidayDate, name, holidayTypes]) => {
        statements.insert.run(holidayDate, name, ...ConvertTypesToColumnValues(holidayTypes));
      });
    }
    if (statements.listBlockingTypes.all().length === 0) {
      DefaultBlockingHolidayTypes.forEach((holidayType) => statements.insertBlockingType.run(holidayType));
    }
  });

  return {
    // I list every holiday, earliest first.
    ListHolidays() {
      return statements.list.all().map(ConvertRowToHoliday);
    },

    // I find one holiday by its id.
    FindHolidayById(id) {
      return ConvertRowToHoliday(statements.findById.get(id));
    },

    // I find the holiday on a date, if there is one.
    FindHolidayByDate(holidayDate) {
      return ConvertRowToHoliday(statements.findByDate.get(holidayDate));
    },

    // I add a holiday and return its new id.
    AddHoliday({ holidayDate, name, holidayTypes }) {
      return Number(statements.insert.run(holidayDate, name, ...ConvertTypesToColumnValues(holidayTypes)).lastInsertRowid);
    },

    // I replace the details of one holiday.
    UpdateHoliday(id, { holidayDate, name, holidayTypes }) {
      statements.update.run(holidayDate, name, ...ConvertTypesToColumnValues(holidayTypes), id);
    },

    // I remove one holiday.
    DeleteHoliday(id) {
      statements.remove.run(id);
    },

    // I list the kinds of holiday that currently block interviews.
    ListBlockingTypes() {
      return statements.listBlockingTypes.all().map((row) => row.holidayType);
    },

    // I replace the blocking kinds in one step, so there is never a moment with only half of them saved.
    ReplaceBlockingTypes(holidayTypes) {
      RunInTransaction(db, () => {
        statements.clearBlockingTypes.run();
        holidayTypes.forEach((holidayType) => statements.insertBlockingType.run(holidayType));
      });
    },
  };
}

module.exports = { CreateHolidayStore };
