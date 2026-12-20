'use strict';

const { Roles } = require('./Roles');
const { InterviewRules } = require('./InterviewRules');

const MaximumBioLength = 300;
const MaximumPhotoBytes = 2 * 1024 * 1024;
const LeaveWindowDays = InterviewRules.SEARCH_HORIZON_DAYS;

const PhonePattern = /^(?=.{7,20}$)\+?[0-9 -]+$/;
const MinimumPhoneDigits = 7;

const PhotoTypes = Object.freeze([
  Object.freeze({ extension: '.jpg', mimeType: 'image/jpeg', signatures: [{ offset: 0, bytes: [0xff, 0xd8, 0xff] }] }),
  Object.freeze({ extension: '.png', mimeType: 'image/png', signatures: [{ offset: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] }] }),
  Object.freeze({ extension: '.webp', mimeType: 'image/webp', signatures: [{ offset: 0, bytes: [0x52, 0x49, 0x46, 0x46] }, { offset: 8, bytes: [0x57, 0x45, 0x42, 0x50] }] }),
]);
const PhotoHeaderBytes = 12;

function CanEditStaffProfile(role) {
  return Object.values(Roles).includes(role) && role !== Roles.CANDIDATE;
}

module.exports = {
  MaximumBioLength, MaximumPhotoBytes, LeaveWindowDays, PhonePattern, MinimumPhoneDigits, PhotoTypes, PhotoHeaderBytes, CanEditStaffProfile,
};
