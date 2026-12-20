'use strict';

const { HolidayTypes, DefaultBlockingHolidayTypes } = require('../config/HolidayRules');
const { DefaultHolidays } = require('../config/DefaultHolidays');
const { ToSqlList } = require('./SchemaHelpers');
const { RunInTransaction } = require('./Transactions');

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

function ConvertRowToHoliday(row) {
  if (!row) return undefined;
  const holidayTypes = [];
  if (row.is_public) holidayTypes.push(HolidayTypes.PUBLIC);
  if (row.is_bank) holidayTypes.push(HolidayTypes.BANK);
  if (row.is_mercantile) holidayTypes.push(HolidayTypes.MERCANTILE);
  if (row.is_poya) holidayTypes.push(HolidayTypes.POYA);
  return { id: row.id, holidayDate: row.holiday_date, name: row.name, holidayTypes };
}

function ConvertTypesToColumnValues(holidayTypes) {
  return [HolidayTypes.PUBLIC, HolidayTypes.BANK, HolidayTypes.MERCANTILE, HolidayTypes.POYA]
    .map((holidayType) => (holidayTypes.includes(holidayType) ? 1 : 0));
}

const HolidayRenameVersion = 1;
const HolidayRenames = [
  ['2026-02-15', 'Mahasivarathri Day', 'Maha Shivarathri Day'],
  ['2027-02-04', 'Independence Day', 'National Day'],
];

function RenameSeededHolidays(db) {
  if (Number(db.prepare('PRAGMA user_version').get().user_version) >= HolidayRenameVersion) return;
  const rename = db.prepare('UPDATE holidays SET name = ? WHERE holiday_date = ? AND name = ?');
  RunInTransaction(db, () => {
    HolidayRenames.forEach(([holidayDate, oldName, newName]) => rename.run(newName, holidayDate, oldName));
    db.exec('PRAGMA user_version = ' + HolidayRenameVersion);
  });
}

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
    ListHolidays() {
      return statements.list.all().map(ConvertRowToHoliday);
    },

    FindHolidayById(id) {
      return ConvertRowToHoliday(statements.findById.get(id));
    },

    FindHolidayByDate(holidayDate) {
      return ConvertRowToHoliday(statements.findByDate.get(holidayDate));
    },

    AddHoliday({ holidayDate, name, holidayTypes }) {
      return Number(statements.insert.run(holidayDate, name, ...ConvertTypesToColumnValues(holidayTypes)).lastInsertRowid);
    },

    UpdateHoliday(id, { holidayDate, name, holidayTypes }) {
      statements.update.run(holidayDate, name, ...ConvertTypesToColumnValues(holidayTypes), id);
    },

    DeleteHoliday(id) {
      statements.remove.run(id);
    },

    ListBlockingTypes() {
      return statements.listBlockingTypes.all().map((row) => row.holidayType);
    },

    ReplaceBlockingTypes(holidayTypes) {
      RunInTransaction(db, () => {
        statements.clearBlockingTypes.run();
        holidayTypes.forEach((holidayType) => statements.insertBlockingType.run(holidayType));
      });
    },
  };
}

module.exports = { CreateHolidayStore };
