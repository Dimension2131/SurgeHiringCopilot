'use strict';

const { IsCvAssessableCriterion } = require('./ApplicationScoring');

const NoEvidenceMessage = 'No supporting evidence found in the CV';
const MaximumProfileItems = 60;

// Returns text reduced to what must agree between a CV and a model quotation: NFKC (ligatures, full-width forms), one
// quote style, no soft hyphens, zero-width characters or bullet glyphs, lower case, and no hyphens or whitespace.
// Why: models straighten curly quotes, swap en dashes for hyphens, repair hyphenation across line breaks and re-flow
// whitespace, none of which changes what the CV says.
function NormaliseEvidenceText(value) {
  return String(value === undefined || value === null ? '' : value)
    .normalize('NFKC')
    .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/[\u2018\u2019\u201A\u201B\u2032\u0060\u00B4]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033\u00AB\u00BB]/g, '"')
    .replace(/[\u2022\u2023\u25AA\u25AB\u25CF\u25E6\u2043\u2219\u00B7\u25A0\u25A1]/g, ' ')
    .toLowerCase()
    .replace(/[\s\u2010-\u2015\u2212\uFE58\uFE63\uFF0D-]+/g, '');
}

function ContainsEvidence(sourceKey, quote) {
  const quoteKey = NormaliseEvidenceText(quote);
  return Boolean(quoteKey && sourceKey.includes(quoteKey));
}

// Returns true when the quote appears in the source after normalisation. The original quotation is kept for display.
function HasExactEvidence(source, quote) {
  return ContainsEvidence(NormaliseEvidenceText(source), quote);
}

// Returns the cleaned anonymised profile item, or null when its quotation is missing from the CV or a field is not
// backed by its own quotation.
function CleanProfileItem(row, type, sourceKey) {
  if (!row || typeof row !== 'object' || typeof row.evidenceQuote !== 'string' || !ContainsEvidence(sourceKey, row.evidenceQuote)) return null;
  const quote = row.evidenceQuote.trim();
  const quoted = (field) => !field || HasExactEvidence(quote, field);

  if (type === 'qualification') {
    const clean = {
      qualification: String(row.qualification || '').trim(),
      fieldOfStudy: String(row.fieldOfStudy || '').trim(),
      year: String(row.year || '').trim(),
      evidenceQuote: quote,
    };
    return clean.qualification && quoted(clean.qualification) && quoted(clean.fieldOfStudy) && quoted(clean.year) ? clean : null;
  }

  if (type === 'experience') {
    const clean = {
      role: String(row.role || '').trim(),
      duration: String(row.duration || '').trim(),
      responsibilities: String(row.responsibilities || '').trim(),
      evidenceQuote: quote,
    };
    return clean.role && quoted(clean.role) && quoted(clean.duration) && quoted(clean.responsibilities) ? clean : null;
  }

  const clean = {
    standardName: String(row.standardName || '').trim(),
    wording: String(row.wording || '').trim(),
    evidenceQuote: quote,
    yearsIfStated: String(row.yearsIfStated || '').trim(),
  };
  return clean.standardName && clean.wording && quoted(clean.wording) && quoted(clean.yearsIfStated) ? clean : null;
}

// Validates a profile list one item at a time and keeps only items with verifiable CV evidence. Returns the kept
// items and how many were dropped. Throws when the section is not a list or has more than MaximumProfileItems items.
function ValidateProfileList(rows, type, sourceKey) {
  if (!Array.isArray(rows) || rows.length > MaximumProfileItems) throw new Error('The AI returned an invalid anonymised profile section.');
  const items = rows.map((row) => CleanProfileItem(row, type, sourceKey)).filter(Boolean);
  return { items, dropped: rows.length - items.length };
}

// Returns the index of the rubric criterion a judgement belongs to. An item with an integer id is matched by that id
// (1-based position in the prompt's skill list); an item without one is matched by skillName, which older stored
// results and test doubles use. Throws for an unknown or repeated skill.
function FindCriterionIndex(item, criteria, taken) {
  if (Number.isInteger(item.id)) {
    const index = item.id - 1;
    if (index < 0 || index >= criteria.length) throw new Error('The AI returned a judgement for an unknown skill id.');
    if (taken.has(index)) throw new Error('The AI returned duplicate skill judgements.');
    return index;
  }
  const name = typeof item.skillName === 'string' ? item.skillName.trim().toLowerCase() : '';
  const matching = name ? criteria.map((criterion, index) => index).filter((index) => String(criteria[index].name).trim().toLowerCase() === name) : [];
  if (!matching.length) throw new Error('The AI returned a judgement for an unknown vacancy skill.');
  const free = matching.find((index) => !taken.has(index));
  if (free === undefined) throw new Error('The AI returned duplicate skill judgements.');
  return free;
}

// Accepts one judgement per CV-assessable rubric skill and replaces missing-skill wording with the agreed neutral
// explanation. Profile items without verifiable evidence are dropped (counted in droppedProfileItems); a judgement
// that is missing, repeated or lacks verifiable evidence rejects the whole assessment.
function ValidateApplicationAssessment(value, cvText, rubric) {
  if (!value || typeof value !== 'object' || !value.profile || !Array.isArray(value.judgements)) {
    throw new Error('The AI returned an incomplete application assessment.');
  }

  const sourceKey = NormaliseEvidenceText(cvText);
  let droppedProfileItems = 0;
  const readList = (rows, type) => {
    const result = ValidateProfileList(rows, type, sourceKey);
    droppedProfileItems += result.dropped;
    return result.items;
  };
  const profile = {
    qualifications: readList(value.profile.qualifications, 'qualification'),
    experience: readList(value.profile.experience, 'experience'),
    skills: readList(value.profile.skills, 'skill'),
    otherSkills: readList(value.profile.otherSkills, 'skill'),
  };

  const criteria = (Array.isArray(rubric) ? rubric : []).filter(IsCvAssessableCriterion);
  if (!criteria.length || value.judgements.length !== criteria.length) {
    throw new Error('The AI did not judge every CV-assessable vacancy skill.');
  }

  const judged = new Map();
  for (const item of value.judgements) {
    if (!item || typeof item !== 'object' || !['MET', 'PARTIAL', 'NOT_FOUND'].includes(item.judgement)) {
      throw new Error('The AI returned an invalid skill judgement.');
    }
    judged.set(FindCriterionIndex(item, criteria, judged), item);
  }

  const judgements = criteria.map((criterion, index) => {
    const item = judged.get(index);
    if (!item) throw new Error('The AI did not judge the vacancy skill "' + criterion.name + '".');

    if (item.judgement === 'NOT_FOUND') {
      if (item.evidenceQuote && String(item.evidenceQuote).trim()) {
        throw new Error('A NOT_FOUND judgement must not contain an invented evidence quotation.');
      }
      return { id: index + 1, skillName: criterion.name, judgement: 'NOT_FOUND', evidenceQuote: '', explanation: NoEvidenceMessage };
    }

    if (typeof item.evidenceQuote !== 'string' || !ContainsEvidence(sourceKey, item.evidenceQuote)) {
      throw new Error('A positive skill judgement must quote text that appears in the redacted CV.');
    }
    return { id: index + 1, skillName: criterion.name, judgement: item.judgement, evidenceQuote: item.evidenceQuote.trim(), explanation: '' };
  });

  return { profile, judgements, droppedProfileItems };
}

module.exports = { ValidateApplicationAssessment, HasExactEvidence, NormaliseEvidenceText, NoEvidenceMessage };
