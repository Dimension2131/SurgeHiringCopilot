'use strict';

const ReferencesHeadingPattern = /^.{0,30}\b(?:references?|referees?)\b.{0,15}$/im;
const PhoneCandidatePattern = /(?<![\w+])(?:\+|0)[\d ().-]{7,18}\d(?!\w)/g;
const MinimumPhoneDigits = 9;
const MaximumPhoneDigits = 15;

function FindPhoneNumberInCvText(cvText) {
  const ownDetails = String(cvText || '').split(ReferencesHeadingPattern)[0];
  for (const match of ownDetails.match(PhoneCandidatePattern) || []) {
    const digitCount = match.replace(/\D/g, '').length;
    if (digitCount >= MinimumPhoneDigits && digitCount <= MaximumPhoneDigits) return match.trim();
  }
  return '';
}

module.exports = { FindPhoneNumberInCvText };
