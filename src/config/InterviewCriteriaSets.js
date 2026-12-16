'use strict';

// I keep the criteria sets here. A criteria set is a named group of things an interviewer scores. Each scored
// interview phase stores the sets it uses (see DefaultInterviewTemplates.js), so a phase never has to guess
// what it scores from its name. Skills are the one set without fixed criterion names, because the skill list
// comes from each vacancy.
const CriteriaSetCodes = Object.freeze({
  SKILLS: 'SKILLS',
  GENERAL: 'GENERAL',
  DESIGN_OWNERSHIP: 'DESIGN_OWNERSHIP',
  LEADERSHIP: 'LEADERSHIP',
  DELIVERY_RISK: 'DELIVERY_RISK',
});

// Part B calls the first two sets "skills" and "general criteria". The other three are the sets added for the
// Senior and Lead levels. "criterionNames" is the full list of names in a set; a phase may use only some of them.
const CriteriaSets = Object.freeze({
  SKILLS: Object.freeze({ name: 'Skills', criterionNames: Object.freeze([]) }),
  GENERAL: Object.freeze({ name: 'General criteria', criterionNames: Object.freeze(['Communication', 'Problem solving', 'Teamwork', 'Professionalism']) }),
  DESIGN_OWNERSHIP: Object.freeze({ name: 'Design and ownership', criterionNames: Object.freeze(['Technical design', 'Architecture', 'Ownership', 'Decision-making']) }),
  LEADERSHIP: Object.freeze({ name: 'Leadership', criterionNames: Object.freeze(['Coaching', 'Conflict handling', 'Delegation', 'Stakeholder management', 'Vision', 'Business alignment']) }),
  DELIVERY_RISK: Object.freeze({ name: 'Delivery and risk', criterionNames: Object.freeze(['Planning and delivery', 'Risk management', 'Prioritisation', 'Trade-offs']) }),
});

// I say whether a text is one of the set codes above.
function IsCriteriaSetCode(value) {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(CriteriaSetCodes, value);
}

// I find the rubric rows that belong to one stored set, using the set code saved on each row. When a phase
// names only some criteria of a set, I pick them by name inside that set, and every one of them must be there,
// otherwise I return nothing: a phase scored on part of its criteria could count as fully scored when it is not.
// When a phase uses the whole set I take whichever rows remain, renamed or not, because HR may edit them.
function FindRubricRowsForSet(rubric, selection) {
  const setRows = rubric.filter((row) => row.criteriaSet === selection.code);
  if (!selection.criterionNames || selection.criterionNames.length === 0) return setRows;
  const wantedNames = selection.criterionNames.map((name) => name.toLowerCase());
  const namedRows = setRows.filter((row) => wantedNames.includes(row.name.toLowerCase()));
  return namedRows.length === wantedNames.length ? namedRows : [];
}

// I find every criterion a phase scores from the sets stored on it. A phase with no stored set, or with a set
// whose rows are not in the rubric, gets { ok: false } and cannot be scored. Rows keep the rubric's own order,
// and a row two sets both name is listed once.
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
