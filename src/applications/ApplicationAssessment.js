'use strict';

const { IsCvAssessableCriterion } = require('./ApplicationScoring');

const NoEvidenceMessage = 'No supporting evidence found in the CV';

// I compare evidence after normalising whitespace, while keeping the original quotation for display.
function HasExactEvidence(source, quote) {
  const normalSource = String(source || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const normalQuote = String(quote || '').replace(/\s+/g, ' ').trim().toLowerCase();
  return Boolean(normalQuote && normalSource.includes(normalQuote));
}

// I validate a profile list and keep only the fields that are safe for an anonymised screening profile.
function ValidateProfileList(rows, type, cvText) {
  if (!Array.isArray(rows) || rows.length > 60) throw new Error('The AI returned an invalid anonymised profile section.');

  return rows.map((row) => {
    if (!row || typeof row !== 'object' || typeof row.evidenceQuote !== 'string' ||
      !HasExactEvidence(cvText, row.evidenceQuote)) {
      throw new Error('An anonymised profile item did not include verifiable CV evidence.');
    }

    if (type === 'qualification') {
      const clean = {
        qualification: String(row.qualification || '').trim(),
        fieldOfStudy: String(row.fieldOfStudy || '').trim(),
        year: String(row.year || '').trim(),
        evidenceQuote: row.evidenceQuote.trim(),
      };
      if (!clean.qualification || !HasExactEvidence(clean.evidenceQuote, clean.qualification) ||
        (clean.fieldOfStudy && !HasExactEvidence(clean.evidenceQuote, clean.fieldOfStudy)) ||
        (clean.year && !HasExactEvidence(clean.evidenceQuote, clean.year))) {
        throw new Error('A qualification contains information that is not present in its evidence quotation.');
      }
      return clean;
    }

    if (type === 'experience') {
      const clean = {
        role: String(row.role || '').trim(),
        duration: String(row.duration || '').trim(),
        responsibilities: String(row.responsibilities || '').trim(),
        evidenceQuote: row.evidenceQuote.trim(),
      };
      if (!clean.role || !HasExactEvidence(clean.evidenceQuote, clean.role) ||
        (clean.duration && !HasExactEvidence(clean.evidenceQuote, clean.duration)) ||
        (clean.responsibilities && !HasExactEvidence(clean.evidenceQuote, clean.responsibilities))) {
        throw new Error('An experience item contains information that is not present in its evidence quotation.');
      }
      return clean;
    }

    const clean = {
      standardName: String(row.standardName || '').trim(),
      wording: String(row.wording || '').trim(),
      evidenceQuote: row.evidenceQuote.trim(),
      yearsIfStated: String(row.yearsIfStated || '').trim(),
    };
    if (!clean.standardName || !clean.wording || !HasExactEvidence(clean.evidenceQuote, clean.wording) ||
      (clean.yearsIfStated && !HasExactEvidence(clean.evidenceQuote, clean.yearsIfStated))) {
      throw new Error('A profile skill contains information that is not present in its evidence quotation.');
    }
    return clean;
  });
}

// I accept one judgement per CV-assessable rubric skill and replace missing-skill wording with the agreed neutral explanation.
function ValidateApplicationAssessment(value, cvText, rubric) {
  if (!value || typeof value !== 'object' || !value.profile || !Array.isArray(value.judgements)) {
    throw new Error('The AI returned an incomplete application assessment.');
  }

  const profile = {
    qualifications: ValidateProfileList(value.profile.qualifications, 'qualification', cvText),
    experience: ValidateProfileList(value.profile.experience, 'experience', cvText),
    skills: ValidateProfileList(value.profile.skills, 'skill', cvText),
    otherSkills: ValidateProfileList(value.profile.otherSkills, 'skill', cvText),
  };

  const criteria = (Array.isArray(rubric) ? rubric : []).filter(IsCvAssessableCriterion);
  if (!criteria.length || value.judgements.length !== criteria.length) {
    throw new Error('The AI did not judge every CV-assessable vacancy skill.');
  }

  const byName = new Map();
  for (const item of value.judgements) {
    if (!item || typeof item.skillName !== 'string' || !['MET', 'PARTIAL', 'NOT_FOUND'].includes(item.judgement)) {
      throw new Error('The AI returned an invalid skill judgement.');
    }
    const key = item.skillName.trim().toLowerCase();
    if (!key || byName.has(key)) throw new Error('The AI returned duplicate skill judgements.');
    byName.set(key, item);
  }

  const judgements = criteria.map((criterion) => {
    const item = byName.get(String(criterion.name).trim().toLowerCase());
    if (!item) throw new Error('The AI did not judge the vacancy skill "' + criterion.name + '".');

    if (item.judgement === 'NOT_FOUND') {
      if (item.evidenceQuote && String(item.evidenceQuote).trim()) {
        throw new Error('A NOT_FOUND judgement must not contain an invented evidence quotation.');
      }
      return {
        skillName: criterion.name,
        judgement: 'NOT_FOUND',
        evidenceQuote: '',
        explanation: NoEvidenceMessage,
      };
    }

    if (typeof item.evidenceQuote !== 'string' || !HasExactEvidence(cvText, item.evidenceQuote)) {
      throw new Error('A positive skill judgement must quote text that appears in the redacted CV.');
    }

    return {
      skillName: criterion.name,
      judgement: item.judgement,
      evidenceQuote: item.evidenceQuote.trim(),
      explanation: '',
    };
  });

  return { profile, judgements };
}

module.exports = { ValidateApplicationAssessment, HasExactEvidence, NoEvidenceMessage };
