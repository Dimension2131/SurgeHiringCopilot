'use strict';

const { Roles } = require('./Roles');

// I name the four kinds a holiday can be. One date can be several at once (a Poya day is also a public
// holiday), so each kind is its own yes/no column rather than a single "type".
const HolidayTypes = Object.freeze({
  PUBLIC: 'PUBLIC',
  BANK: 'BANK',
  MERCANTILE: 'MERCANTILE',
  POYA: 'POYA',
});

// I keep the words shown on screen for each kind next to the codes.
const HolidayTypeLabels = Object.freeze({
  PUBLIC: 'Public',
  BANK: 'Bank',
  MERCANTILE: 'Mercantile',
  POYA: 'Poya',
});

// I block only public holidays until the IT admin chooses otherwise.
const DefaultBlockingHolidayTypes = Object.freeze([HolidayTypes.PUBLIC]);

// I decide "today" by the calendar in Sri Lanka, wherever the server happens to be.
const CompanyTimeZone = 'Asia/Colombo';

const HolidayNameLength = Object.freeze({ MIN: 2, MAX: 100 });

// I let only the IT admin see and change the holiday table.
function CanManageHolidays(role) {
  return role === Roles.IT_ADMIN;
}

module.exports = {
  HolidayTypes, HolidayTypeLabels, DefaultBlockingHolidayTypes, CompanyTimeZone, HolidayNameLength, CanManageHolidays,
};
