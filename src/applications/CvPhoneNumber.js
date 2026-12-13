'use strict';

// Referees' numbers usually sit under a short heading like this, so I ignore everything from that heading on.
const ReferencesHeadingPattern = /^.{0,30}\b(?:references?|referees?)\b.{0,15}$/im;
// I only accept numbers that start with + or 0, which keeps years and date ranges out.
const PhoneCandidatePattern = /(?<![\w+])(?:\+|0)[\d ().-]{7,18}\d(?!\w)/g;
const MinimumPhoneDigits = 9;
const MaximumPhoneDigits = 15;

// I return the first likely phone number in a CV, or an empty string. It is a guess, so the page says unverified.
function FindPhoneNumberInCvText(cvText) {
  const ownDetails = String(cvText || '').split(ReferencesHeadingPattern)[0];
  for (const match of ownDetails.match(PhoneCandidatePattern) || []) {
    const digitCount = match.replace(/\D/g, '').length;
    if (digitCount >= MinimumPhoneDigits && digitCount <= MaximumPhoneDigits) return match.trim();
  }
  return '';
}

module.exports = { FindPhoneNumberInCvText };
