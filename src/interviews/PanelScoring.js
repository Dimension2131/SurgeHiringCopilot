'use strict';

// I turn the accepted interviewers of one interview phase into the single row the hiring manager reads. I group the
// members, work out the average of their scores for each criterion, and then the weighted average across criteria.
// I do all the arithmetic here in code, never with AI. I also decide when a panel's scores may be shown: while a panel
// of two or more is still being scored, I hide every member's scores and notes, so nobody can be steered by a
// colleague's score before the whole panel has finished. A phase with one interviewer is never hidden.
const { DecisionLimits, DecisionMessages, PanelScoreLimits } = require('../config/HiringDecisionRules');

// I round an average to the agreed number of places. I round only here, at the very end of a calculation, so two
// rounding steps never add up.
function RoundAverage(value) {
  const scale = Math.pow(10, DecisionLimits.AVERAGE_DECIMAL_PLACES);
  return Math.round(value * scale) / scale;
}

// I work out the plain mean of the members' scores for one criterion. I return null while any member has not scored it.
function CalculateMeanScore(scores) {
  if (scores.length === 0 || scores.some((score) => score === null)) return null;
  return scores.reduce((sum, score) => sum + score, 0) / scores.length;
}

// I work out the weighted average of the unrounded means: each mean times its weight, over the total weight. I return
// null until every criterion has a mean, so a half-scored panel never shows a number.
function CalculateWeightedMeanAverage(criteria) {
  if (criteria.length === 0 || criteria.some((criterion) => criterion.meanScore === null)) return null;
  const totalWeight = criteria.reduce((sum, criterion) => sum + criterion.weight, 0);
  const weightedPoints = criteria.reduce((sum, criterion) => sum + criterion.weight * criterion.meanScore, 0);
  return RoundAverage(weightedPoints / totalWeight);
}

// I say whether a panel's scores may be shown. One interviewer is always shown. A bigger panel is shown only when no
// seat is still waiting to be accepted and every accepted member has scored every criterion.
function IsPanelRevealed(panelSize, memberCount, fullyScoredCount) {
  if (panelSize <= PanelScoreLimits.SINGLE_INTERVIEWER_SIZE) return true;
  return memberCount >= panelSize && fullyScoredCount === memberCount;
}

// I describe a panel that is still being scored, with how many members have finished, and no scores.
function DescribeHiddenPanel(panelSize, memberCount, fullyScoredCount) {
  const waitingSeats = Math.max(panelSize, memberCount);
  return DecisionMessages.PANEL_HIDDEN_PREFIX + fullyScoredCount + ' of ' + waitingSeats + ' have scored.';
}

// I build the row for one phase from its members. Each member is { bookingId, interviewerName, interviewDate,
// isFullyScored, criteria: [{ criterionId, name, category, weight, score, note, updatedAt }] }, in booking order.
function BuildPanelRow({ phaseName, phasePosition, panelSize, criteriaNote, members }) {
  const fullyScoredCount = members.filter((member) => member.isFullyScored).length;
  const isRevealed = IsPanelRevealed(panelSize, members.length, fullyScoredCount);
  const criteriaShape = members.length > 0 ? members[0].criteria : [];
  const averages = criteriaShape.map((criterion, index) => {
    const meanScore = isRevealed ? CalculateMeanScore(members.map((member) => member.criteria[index].score)) : null;
    return { criterionId: criterion.criterionId, name: criterion.name, category: criterion.category, weight: criterion.weight,
      meanScore, averageScore: meanScore === null ? null : RoundAverage(meanScore) };
  });
  const weightedAverage = isRevealed ? CalculateWeightedMeanAverage(averages) : null;
  return {
    phaseName, phasePosition, panelSize, criteriaNote, isRevealed,
    panelNote: isRevealed ? '' : DescribeHiddenPanel(panelSize, members.length, fullyScoredCount),
    criteria: averages.map(({ criterionId, name, category, weight, averageScore }) => ({ criterionId, name, category, weight, averageScore })),
    members: members.map((member) => Object.assign({}, member, { criteria: isRevealed ? member.criteria : [] })),
    isFullyScored: isRevealed && weightedAverage !== null,
    weightedAverage,
  };
}

// I group accepted bookings (already in phase and booking order) by phase position, keeping that order.
function GroupBookingsByPhase(bookings) {
  const groups = [];
  bookings.forEach((booking) => {
    const last = groups[groups.length - 1];
    if (last && last[0].phasePosition === booking.phasePosition) last.push(booking);
    else groups.push([booking]);
  });
  return groups;
}

module.exports = { RoundAverage, CalculateMeanScore, CalculateWeightedMeanAverage, IsPanelRevealed, BuildPanelRow, GroupBookingsByPhase };
