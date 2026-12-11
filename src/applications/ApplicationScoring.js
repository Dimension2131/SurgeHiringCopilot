'use strict';

const InterviewOnlyCriteria = new Set(['communication', 'problem solving', 'teamwork', 'professionalism']);
const JudgementFactors = Object.freeze({ MET: 1, PARTIAL: 0.5, NOT_FOUND: 0 });

// I keep the four fixed interview criteria out of CV scoring, including on older rubric rows without a scope field.
function IsCvAssessableCriterion(criterion) {
  if (!criterion) return false;
  if (criterion.assessmentScope) return criterion.assessmentScope === 'CV';
  return !InterviewOnlyCriteria.has(String(criterion.name || '').trim().toLowerCase());
}

// I calculate scores from validated judgements and the vacancy's saved weights, never from an AI-generated number.
function CalculateApplicationScore(rubric, judgements) {
  const criteria = (Array.isArray(rubric) ? rubric : []).filter(IsCvAssessableCriterion);
  if (!criteria.length) throw new Error('No CV-assessable vacancy skills are configured.');

  const judgementMap = new Map();
  for (const judgement of Array.isArray(judgements) ? judgements : []) {
    const key = String(judgement.skillName || '').trim().toLowerCase();
    if (!key || judgementMap.has(key)) throw new Error('The skill judgements are missing or duplicated.');
    judgementMap.set(key, judgement);
  }

  let mustHaveWeight = 0;
  let mustHaveEarned = 0;
  let overallWeight = 0;
  let overallEarned = 0;
  const scoredJudgements = [];

  for (const criterion of criteria) {
    if (!Number.isInteger(criterion.weight) || criterion.weight < 1 || criterion.weight > 5 ||
      !['MUST_HAVE', 'NICE_TO_HAVE'].includes(criterion.category)) {
      throw new Error('The saved vacancy rubric contains an invalid weight or category.');
    }

    const key = String(criterion.name || '').trim().toLowerCase();
    const judgement = judgementMap.get(key);
    if (!judgement || !Object.hasOwn(JudgementFactors, judgement.judgement)) {
      throw new Error('A vacancy skill is missing a valid judgement.');
    }

    const evidenceQuote = String(judgement.evidenceQuote || '');
    if (judgement.judgement === 'NOT_FOUND' && evidenceQuote.trim()) {
      throw new Error('A NOT_FOUND judgement cannot contain an evidence quotation.');
    }
    if (judgement.judgement !== 'NOT_FOUND' && !evidenceQuote.trim()) {
      throw new Error('A positive skill judgement must include CV evidence.');
    }

    const earned = criterion.weight * JudgementFactors[judgement.judgement];
    overallWeight += criterion.weight;
    overallEarned += earned;
    if (criterion.category === 'MUST_HAVE') {
      mustHaveWeight += criterion.weight;
      mustHaveEarned += earned;
    }

    scoredJudgements.push({
      skillName: criterion.name,
      category: criterion.category,
      weight: criterion.weight,
      judgement: judgement.judgement,
      evidenceQuote: judgement.judgement === 'NOT_FOUND' ? '' : evidenceQuote,
      explanation: judgement.judgement === 'NOT_FOUND'
        ? 'No supporting evidence found in the CV'
        : '',
    });
  }

  if (mustHaveWeight <= 0 || overallWeight <= 0) {
    throw new Error('At least one must-have CV skill is required before an application can be scored.');
  }

  return {
    mustHaveCoverage: (mustHaveEarned / mustHaveWeight) * 100,
    overallScore: (overallEarned / overallWeight) * 100,
    mustHaveEarned,
    mustHaveWeight,
    overallEarned,
    overallWeight,
    judgements: scoredJudgements,
  };
}

// I assign equal rank numbers to exact ties and never use application dates or IDs to separate them.
function RankApplications(applications) {
  const sorted = (Array.isArray(applications) ? applications : []).slice().sort((left, right) => {
    if (left.mustHaveCoverage !== right.mustHaveCoverage) return right.mustHaveCoverage - left.mustHaveCoverage;
    if (left.overallScore !== right.overallScore) return right.overallScore - left.overallScore;
    return 0;
  });

  let rank = 0;
  let previous = null;
  return sorted.map((application, index) => {
    if (!previous || application.mustHaveCoverage !== previous.mustHaveCoverage ||
      application.overallScore !== previous.overallScore) {
      rank = index + 1;
    }
    previous = application;
    return Object.assign({}, application, { rank });
  });
}

module.exports = { CalculateApplicationScore, RankApplications, IsCvAssessableCriterion, InterviewOnlyCriteria };
