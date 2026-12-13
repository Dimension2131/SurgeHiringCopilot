'use strict';

const { HolidayTypes } = require('./HolidayRules');

// I seed the Sri Lankan holidays for 2026 and 2027 once, when the table is first created. Public and bank
// dates follow Gazettes 2438/22 (2026) and 2493/05 (2027), plus amendment 2485/14, which moved the day
// after Vesak 2026 from 2 May to 31 May. Mercantile marks follow the Central Bank lists. I copied these
// from secondary transcriptions, so someone should compare them with the gazettes before relying on them.
const PublicAndBank = Object.freeze([HolidayTypes.PUBLIC, HolidayTypes.BANK]);
const Mercantile = Object.freeze([...PublicAndBank, HolidayTypes.MERCANTILE]);
const Poya = Object.freeze([...PublicAndBank, HolidayTypes.POYA]);
const MercantilePoya = Object.freeze([...Mercantile, HolidayTypes.POYA]);

const DefaultHolidays = Object.freeze([
  ['2026-01-03', 'Duruthu Full Moon Poya Day', Poya],
  ['2026-01-15', 'Tamil Thai Pongal Day', Mercantile],
  ['2026-02-01', 'Navam Full Moon Poya Day', Poya],
  ['2026-02-04', 'National Day', Mercantile],
  ['2026-02-15', 'Maha Shivarathri Day', PublicAndBank],
  ['2026-03-02', 'Medin Full Moon Poya Day', Poya],
  ['2026-03-21', 'Id Ul-Fitr (Ramazan Festival Day)', PublicAndBank],
  ['2026-04-01', 'Bak Full Moon Poya Day', Poya],
  ['2026-04-03', 'Good Friday', PublicAndBank],
  ['2026-04-13', 'Day Prior to Sinhala and Tamil New Year Day', Mercantile],
  ['2026-04-14', 'Sinhala and Tamil New Year Day', Mercantile],
  ['2026-05-01', 'Vesak Full Moon Poya Day and May Day', MercantilePoya],
  ['2026-05-28', 'Id Ul-Alha (Hajj Festival Day)', PublicAndBank],
  ['2026-05-30', 'Adhi Poson Full Moon Poya Day', Poya],
  ['2026-05-31', 'Day Following Vesak Full Moon Poya Day', Mercantile],
  ['2026-06-29', 'Poson Full Moon Poya Day', Poya],
  ['2026-07-29', 'Esala Full Moon Poya Day', Poya],
  ['2026-08-26', 'Milad un-Nabi (Holy Prophet’s Birthday)', Mercantile],
  ['2026-08-27', 'Nikini Full Moon Poya Day', Poya],
  ['2026-09-26', 'Binara Full Moon Poya Day', Poya],
  ['2026-10-25', 'Vap Full Moon Poya Day', Poya],
  ['2026-11-08', 'Deepavali Festival Day', PublicAndBank],
  ['2026-11-24', 'Il Full Moon Poya Day', Poya],
  ['2026-12-23', 'Unduvap Full Moon Poya Day', Poya],
  ['2026-12-25', 'Christmas Day', Mercantile],
  ['2027-01-15', 'Tamil Thai Pongal Day', Mercantile],
  ['2027-01-22', 'Duruthu Full Moon Poya Day', Poya],
  ['2027-02-04', 'National Day', Mercantile],
  ['2027-02-20', 'Navam Full Moon Poya Day', Poya],
  ['2027-03-06', 'Maha Shivarathri Day', PublicAndBank],
  ['2027-03-10', 'Id Ul-Fitr (Ramazan Festival Day)', PublicAndBank],
  ['2027-03-22', 'Medin Full Moon Poya Day', Poya],
  ['2027-03-26', 'Good Friday', PublicAndBank],
  ['2027-04-13', 'Day Prior to Sinhala and Tamil New Year Day', Mercantile],
  ['2027-04-14', 'Sinhala and Tamil New Year Day', Mercantile],
  ['2027-04-20', 'Bak Full Moon Poya Day', Poya],
  ['2027-05-01', 'May Day', Mercantile],
  ['2027-05-17', 'Id Ul-Alha (Hajj Festival Day)', PublicAndBank],
  ['2027-05-19', 'Vesak Full Moon Poya Day', Poya],
  ['2027-05-20', 'Day Following Vesak Full Moon Poya Day', Mercantile],
  ['2027-06-18', 'Poson Full Moon Poya Day', Poya],
  ['2027-07-18', 'Esala Full Moon Poya Day', Poya],
  ['2027-08-15', 'Milad un-Nabi (Holy Prophet’s Birthday)', Mercantile],
  ['2027-08-16', 'Nikini Full Moon Poya Day', Poya],
  ['2027-09-15', 'Binara Full Moon Poya Day', Poya],
  ['2027-10-15', 'Vap Full Moon Poya Day', Poya],
  ['2027-10-28', 'Deepavali Festival Day', PublicAndBank],
  ['2027-11-13', 'Il Full Moon Poya Day', Poya],
  ['2027-12-13', 'Unduvap Full Moon Poya Day', Poya],
  ['2027-12-25', 'Christmas Day', Mercantile],
]);

module.exports = { DefaultHolidays };
