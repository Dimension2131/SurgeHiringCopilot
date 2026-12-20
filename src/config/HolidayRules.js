'use strict';

const { Roles } = require('./Roles');

const HolidayTypes = Object.freeze({
  PUBLIC: 'PUBLIC',
  BANK: 'BANK',
  MERCANTILE: 'MERCANTILE',
  POYA: 'POYA',
});

const HolidayTypeLabels = Object.freeze({
  PUBLIC: 'Public',
  BANK: 'Bank',
  MERCANTILE: 'Mercantile',
  POYA: 'Poya',
});

const DefaultBlockingHolidayTypes = Object.freeze([HolidayTypes.PUBLIC]);

const CompanyTimeZone = 'Asia/Colombo';

const HolidayNameLength = Object.freeze({ MIN: 2, MAX: 100 });

function CanManageHolidays(role) {
  return role === Roles.IT_ADMIN;
}

module.exports = {
  HolidayTypes, HolidayTypeLabels, DefaultBlockingHolidayTypes, CompanyTimeZone, HolidayNameLength, CanManageHolidays,
};
