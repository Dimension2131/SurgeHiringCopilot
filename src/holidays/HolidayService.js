'use strict';

// I hold the holiday rules: who may change them, what a valid holiday looks like, that past dates stay as
// they are, and whether a date blocks an interview.
const { HolidayTypes, HolidayTypeLabels, CompanyTimeZone, HolidayNameLength, CanManageHolidays } = require('../config/HolidayRules');

const DatePattern = /^\d{4}-\d{2}-\d{2}$/;

// I check that the text is a real calendar date written as YYYY-MM-DD (so not 30 February).
function IsCalendarDate(value) {
  if (typeof value !== 'string' || !DatePattern.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

// I work out today's date in Sri Lanka as YYYY-MM-DD.
function FormatCompanyDate(moment) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: CompanyTimeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(moment);
  const Part = (type) => parts.find((part) => part.type === type).value;
  return Part('year') + '-' + Part('month') + '-' + Part('day');
}

// I check that a list holds at least one holiday kind and nothing I do not know, and drop repeats.
function ReadHolidayTypes(value) {
  const known = Object.values(HolidayTypes);
  if (!Array.isArray(value) || value.length === 0 || !value.every((entry) => known.includes(entry))) return null;
  return known.filter((holidayType) => value.includes(holidayType));
}

// I check the three fields of a holiday and return either the cleaned values or a message per field.
function ReadHolidayFields(body, todayDate) {
  const fields = {};
  const holidayDate = body.holidayDate;
  if (!IsCalendarDate(holidayDate)) fields.holidayDate = 'Enter a real date.';
  else if (holidayDate < todayDate) fields.holidayDate = 'Choose today or a later date.';

  const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
  if (name.length < HolidayNameLength.MIN || name.length > HolidayNameLength.MAX) {
    fields.name = 'Enter a name of ' + HolidayNameLength.MIN + ' to ' + HolidayNameLength.MAX + ' characters.';
  }

  const holidayTypes = ReadHolidayTypes(body.holidayTypes);
  if (!holidayTypes) fields.holidayTypes = 'Choose at least one holiday type.';

  return Object.keys(fields).length > 0 ? { fields } : { holiday: { holidayDate, name, holidayTypes } };
}

// I build a refusal in the same shape as the other services.
function Refuse(status, error, fields) {
  return { ok: false, status, error, fields };
}

// I build the holiday service. "getCurrentTime" lets a test fix what today is.
function CreateHolidayService({ holidayStore, logger, getCurrentTime = () => new Date() }) {
  // I refuse anyone who is not the IT admin.
  function RefuseUnlessAllowed(user) {
    return user && CanManageHolidays(user.role) ? null : Refuse(403, "You don't have access to holidays.");
  }

  // I say whether the date is a holiday of a kind that blocks interviews. Interview booking calls this, so
  // a badly written date is a bug and I throw rather than quietly answering "not a holiday".
  function IsBlockingHoliday(holidayDate) {
    if (!IsCalendarDate(holidayDate)) throw new TypeError('IsBlockingHoliday needs a date written as YYYY-MM-DD.');
    const holiday = holidayStore.FindHolidayByDate(holidayDate);
    if (!holiday) return false;
    const blockingTypes = holidayStore.ListBlockingTypes();
    return holiday.holidayTypes.some((holidayType) => blockingTypes.includes(holidayType));
  }

  // I say whether any holidays are loaded for a year, so callers can warn instead of trusting an empty one.
  function HasHolidaysForYear(year) {
    return holidayStore.ListHolidays().some((holiday) => holiday.holidayDate.startsWith(year + '-'));
  }

  // I return everything the admin page shows, marking which rows block and which can still be changed.
  function ListHolidaysForAdmin(user) {
    const refusal = RefuseUnlessAllowed(user);
    if (refusal) return refusal;
    const todayDate = FormatCompanyDate(getCurrentTime());
    const blockingTypes = holidayStore.ListBlockingTypes();
    const holidays = holidayStore.ListHolidays().map((holiday) => Object.assign({}, holiday, {
      isBlocking: holiday.holidayTypes.some((holidayType) => blockingTypes.includes(holidayType)),
      isEditable: holiday.holidayDate >= todayDate,
    }));
    return { ok: true, todayDate, holidays, blockingTypes, holidayTypeLabels: HolidayTypeLabels };
  }

  // I add or change a holiday. "existingId" is null for a new one.
  function SaveHoliday(user, existingId, body) {
    const refusal = RefuseUnlessAllowed(user);
    if (refusal) return refusal;
    const todayDate = FormatCompanyDate(getCurrentTime());
    if (existingId !== null) {
      const existing = holidayStore.FindHolidayById(existingId);
      if (!existing) return Refuse(404, "That holiday doesn't exist.");
      if (existing.holidayDate < todayDate) return Refuse(409, "Past holidays can't be changed.");
    }
    const { holiday, fields } = ReadHolidayFields(body, todayDate);
    if (fields) return Refuse(400, 'Please fix the highlighted fields.', fields);
    const clash = holidayStore.FindHolidayByDate(holiday.holidayDate);
    if (clash && clash.id !== existingId) {
      return Refuse(409, 'That date already has a holiday.', { holidayDate: 'That date already has a holiday: ' + clash.name + '. Edit it instead.' });
    }
    let holidayId = existingId;
    if (existingId === null) holidayId = holidayStore.AddHoliday(holiday);
    else holidayStore.UpdateHoliday(existingId, holiday);
    logger.LogInfo('Holiday ' + holidayId + ' (' + holiday.holidayDate + ') saved by user ' + user.id + '.');
    return { ok: true, holidayId };
  }

  // I remove a holiday that has not passed yet.
  function DeleteHoliday(user, holidayId) {
    const refusal = RefuseUnlessAllowed(user);
    if (refusal) return refusal;
    const existing = holidayStore.FindHolidayById(holidayId);
    if (!existing) return Refuse(404, "That holiday doesn't exist.");
    if (existing.holidayDate < FormatCompanyDate(getCurrentTime())) return Refuse(409, "Past holidays can't be deleted.");
    holidayStore.DeleteHoliday(holidayId);
    logger.LogInfo('Holiday ' + holidayId + ' (' + existing.holidayDate + ') deleted by user ' + user.id + '.');
    return { ok: true };
  }

  // I change which kinds of holiday block interviews.
  function ChangeBlockingTypes(user, body) {
    const refusal = RefuseUnlessAllowed(user);
    if (refusal) return refusal;
    const holidayTypes = ReadHolidayTypes(body.holidayTypes);
    if (!holidayTypes) {
      return Refuse(400, 'Choose at least one holiday type.', { holidayTypes: 'Choose at least one holiday type.' });
    }
    holidayStore.ReplaceBlockingTypes(holidayTypes);
    logger.LogInfo('Blocking holiday types set to ' + holidayTypes.join(', ') + ' by user ' + user.id + '.');
    return { ok: true, blockingTypes: holidayTypes };
  }

  return { IsBlockingHoliday, HasHolidaysForYear, ListHolidaysForAdmin, SaveHoliday, DeleteHoliday, ChangeBlockingTypes };
}

module.exports = { CreateHolidayService, IsCalendarDate, FormatCompanyDate };
