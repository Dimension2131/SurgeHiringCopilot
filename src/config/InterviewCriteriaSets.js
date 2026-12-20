'use strict';

const CriteriaSetCodes = Object.freeze({
  SKILLS: 'SKILLS',
  GENERAL: 'GENERAL',
  DESIGN_OWNERSHIP: 'DESIGN_OWNERSHIP',
  LEADERSHIP: 'LEADERSHIP',
  DELIVERY_RISK: 'DELIVERY_RISK',
});

const CriteriaSets = Object.freeze({
  SKILLS: Object.freeze({ name: 'Skills', criterionNames: Object.freeze([]) }),
  GENERAL: Object.freeze({ name: 'General criteria', criterionNames: Object.freeze(['Communication', 'Problem solving', 'Teamwork', 'Professionalism']) }),
  DESIGN_OWNERSHIP: Object.freeze({ name: 'Design and ownership', criterionNames: Object.freeze(['Technical design', 'Architecture', 'Ownership', 'Decision-making']) }),
  LEADERSHIP: Object.freeze({ name: 'Leadership', criterionNames: Object.freeze(['Coaching', 'Conflict handling', 'Delegation', 'Stakeholder management', 'Vision', 'Business alignment']) }),
  DELIVERY_RISK: Object.freeze({ name: 'Delivery and risk', criterionNames: Object.freeze(['Planning and delivery', 'Risk management', 'Prioritisation', 'Trade-offs']) }),
});

function IsCriteriaSetCode(value) {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(CriteriaSetCodes, value);
}

function FindRubricRowsForSet(rubric, selection) {
  const setRows = rubric.filter((row) => row.criteriaSet === selection.code);
  if (!selection.criterionNames || selection.criterionNames.length === 0) return setRows;
  const wantedNames = selection.criterionNames.map((name) => name.toLowerCase());
  const namedRows = setRows.filter((row) => wantedNames.includes(row.name.toLowerCase()));
  return namedRows.length === wantedNames.length ? namedRows : [];
}

function FindCriteriaForPhase(rubric, phaseSets) {
  if (!phaseSets || phaseSets.length === 0) return { ok: false };
  const foundIds = new Set();
  for (const selection of phaseSets) {
    const rows = FindRubricRowsForSet(rubric, selection);
    if (rows.length === 0) return { ok: false };
    rows.forEach((row) => foundIds.add(row.id));
  }
  return { ok: true, criteria: rubric.filter((row) => foundIds.has(row.id)) };
}

module.exports = { CriteriaSetCodes, CriteriaSets, IsCriteriaSetCode, FindRubricRowsForSet, FindCriteriaForPhase };
