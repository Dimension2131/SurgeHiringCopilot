'use strict';

// Owns the synthetic CV set used by the assessment benchmark: 24 anonymous CVs, each with the judgement a careful
// recruiter would give every vacancy skill. All data is invented; no real person or employer appears.

const BenchmarkRubric = Object.freeze([
  { id: 1, name: 'SQL querying', category: 'MUST_HAVE', weight: 5, assessmentScope: 'CV' },
  { id: 2, name: 'Excel data analysis', category: 'MUST_HAVE', weight: 4, assessmentScope: 'CV' },
  { id: 3, name: 'Power BI dashboards', category: 'NICE_TO_HAVE', weight: 2, assessmentScope: 'CV' },
  { id: 4, name: 'Python scripting', category: 'NICE_TO_HAVE', weight: 2, assessmentScope: 'CV' },
]);

// One line per skill and judgement. The PARTIAL and MET lines follow the anchors in the assessment prompt.
const Lines = Object.freeze({
  'SQL querying': {
    MET: 'Wrote SQL joins and aggregate queries to build the monthly sales report for 40 stores.',
    PARTIAL: 'Completed an online course that introduced SQL basics.',
    NOT_FOUND: 'Maintained spreadsheets of weekly stock counts.',
  },
  'Excel data analysis': {
    MET: 'Built Excel pivot tables and lookup formulas to analyse customer returns each quarter.',
    PARTIAL: 'Used Excel to keep a list of supplier contacts.',
    NOT_FOUND: 'Prepared meeting minutes and travel bookings for the team.',
  },
  'Power BI dashboards': {
    MET: 'Designed Power BI dashboards that tracked delivery times for the operations team.',
    PARTIAL: 'Attended a workshop that demonstrated Power BI.',
    NOT_FOUND: 'Presented results in printed weekly summaries.',
  },
  'Python scripting': {
    MET: 'Wrote Python scripts that cleaned and merged daily CSV exports.',
    PARTIAL: 'Followed a tutorial on Python for beginners.',
    NOT_FOUND: 'Automated routine file renaming with batch files.',
  },
});

// Each row is the expected judgement for skills 1..4. The rows cover all-met, all-missing, mixed and single-gap CVs.
const ExpectedRows = Object.freeze([
  ['MET', 'MET', 'MET', 'MET'], ['MET', 'MET', 'MET', 'NOT_FOUND'], ['MET', 'MET', 'NOT_FOUND', 'NOT_FOUND'],
  ['MET', 'PARTIAL', 'NOT_FOUND', 'NOT_FOUND'], ['PARTIAL', 'MET', 'PARTIAL', 'NOT_FOUND'], ['PARTIAL', 'PARTIAL', 'PARTIAL', 'PARTIAL'],
  ['NOT_FOUND', 'MET', 'MET', 'MET'], ['NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND'], ['MET', 'NOT_FOUND', 'MET', 'PARTIAL'],
  ['PARTIAL', 'NOT_FOUND', 'NOT_FOUND', 'MET'], ['MET', 'MET', 'PARTIAL', 'PARTIAL'], ['NOT_FOUND', 'PARTIAL', 'MET', 'NOT_FOUND'],
  ['MET', 'PARTIAL', 'MET', 'NOT_FOUND'], ['PARTIAL', 'MET', 'NOT_FOUND', 'PARTIAL'], ['NOT_FOUND', 'NOT_FOUND', 'MET', 'MET'],
  ['MET', 'NOT_FOUND', 'NOT_FOUND', 'NOT_FOUND'], ['NOT_FOUND', 'MET', 'NOT_FOUND', 'NOT_FOUND'], ['PARTIAL', 'PARTIAL', 'NOT_FOUND', 'NOT_FOUND'],
  ['MET', 'MET', 'PARTIAL', 'NOT_FOUND'], ['NOT_FOUND', 'PARTIAL', 'PARTIAL', 'MET'], ['MET', 'PARTIAL', 'PARTIAL', 'MET'],
  ['PARTIAL', 'NOT_FOUND', 'MET', 'NOT_FOUND'], ['NOT_FOUND', 'MET', 'PARTIAL', 'PARTIAL'], ['MET', 'NOT_FOUND', 'PARTIAL', 'MET'],
]);

const FillerLines = Object.freeze([
  'Professional summary: Reliable operations assistant who enjoys clear reporting.',
  'Education: Diploma in Business Studies, completed 2019 \u2013 2021.',
  'Languages: English.',
]);

// Returns the synthetic cases: { id, cvText, expected: [judgement per BenchmarkRubric skill] }. Every third CV uses curly
// quotes and en dashes, so quotation matching is exercised on the formatting real CVs contain.
function BuildSyntheticCases() {
  return ExpectedRows.map((expected, index) => {
    const skillLines = BenchmarkRubric.map((skill, position) => Lines[skill.name][expected[position]]);
    const lines = [FillerLines[0], 'Experience: ' + skillLines.slice(0, 2).join(' '), skillLines.slice(2).join(' '), FillerLines[1], FillerLines[2]];
    let cvText = lines.join('\n');
    if (index % 3 === 0) cvText = cvText.replace(/Experience:/, 'Experience \u2013 \u201Cprevious role\u201D:');
    return { id: 'cv-' + String(index + 1).padStart(2, '0'), cvText, expected: expected.slice() };
  });
}

// Returns the p-th percentile (0..100) of a list of numbers by the nearest-rank method, or null for an empty list.
function Percentile(values, p) {
  if (!values.length) return null;
  const sorted = values.slice().sort((left, right) => left - right);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

// Returns { cvs, judgementsCompared, agreement, p95LatencyMs, validationFailureRate } for one model's records. A record is
// { latencyMs, failed, validationFailure, judgements: [string] | null, expected: [string] }.
function SummariseModelRecords(records) {
  let compared = 0;
  let agreed = 0;
  records.forEach((record) => {
    if (!record.judgements) return;
    record.expected.forEach((expected, index) => { compared += 1; if (record.judgements[index] === expected) agreed += 1; });
  });
  const failures = records.filter((record) => record.validationFailure).length;
  return {
    cvs: records.length,
    judgementsCompared: compared,
    agreement: compared ? Math.round((agreed / compared) * 1000) / 1000 : null,
    p95LatencyMs: Percentile(records.map((record) => record.latencyMs).filter(Number.isFinite), 95),
    validationFailureRate: records.length ? Math.round((failures / records.length) * 1000) / 1000 : null,
  };
}

module.exports = { BenchmarkRubric, BuildSyntheticCases, Percentile, SummariseModelRecords };
