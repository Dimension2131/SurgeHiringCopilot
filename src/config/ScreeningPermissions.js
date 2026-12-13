'use strict';

const { Roles } = require('./Roles');

// I decide here which roles may open the HR screening list, and nowhere else. I keep this list separate from
// the requisition permissions on purpose: the screening list shows anonymised candidate evidence, so a future
// change to who reviews requisitions must never quietly open it to more people.
const RolesThatCanViewScreening = Object.freeze([Roles.HR_RECRUITER]);

// I say whether a role may see the ranked, anonymised applications. Only HR recruiters may.
function CanViewScreening(role) {
  return RolesThatCanViewScreening.includes(role);
}

module.exports = { CanViewScreening };
