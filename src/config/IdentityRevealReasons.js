'use strict';

const IdentityRevealReasonCodes = Object.freeze({ CONTACT_FOR_INTERVIEW: 'CONTACT_FOR_INTERVIEW', OTHER: 'OTHER' });

const IdentityRevealReasons = Object.freeze([
  Object.freeze({ code: IdentityRevealReasonCodes.CONTACT_FOR_INTERVIEW, label: 'Contact for interview', needsText: false }),
  Object.freeze({ code: IdentityRevealReasonCodes.OTHER, label: 'Other', needsText: true }),
]);

const MinimumOtherReasonCharacters = 5;
const MaximumOtherReasonCharacters = 300;
const OtherReasonPrefix = 'Other: ';

function BuildIdentityRevealReasonText(reasonCode, otherReasonText) {
  const reason = IdentityRevealReasons.find((candidate) => candidate.code === reasonCode);
  if (!reason) return { ok: false, error: 'Please pick a reason from the list.' };
  if (!reason.needsText) return { ok: true, reasonText: reason.label };
  const typedText = String(otherReasonText || '').trim();
  if (typedText.length < MinimumOtherReasonCharacters || typedText.length > MaximumOtherReasonCharacters) {
    return { ok: false, error: 'Please explain the reason in ' + MinimumOtherReasonCharacters + ' to ' + MaximumOtherReasonCharacters + ' characters.' };
  }
  return { ok: true, reasonText: OtherReasonPrefix + typedText };
}

module.exports = { IdentityRevealReasons, IdentityRevealReasonCodes, BuildIdentityRevealReasonText };
