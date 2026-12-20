'use strict';

const { DecisionLimits, DecisionMessages, PanelScoreLimits } = require('../config/HiringDecisionRules');

function RoundAverage(value) {
  const scale = Math.pow(10, DecisionLimits.AVERAGE_DECIMAL_PLACES);
  return Math.round(value * scale) / scale;
}

function CalculateMeanScore(scores) {
  if (scores.length === 0 || scores.some((score) => score === null)) return null;
  return scores.reduce((sum, score) => sum + score, 0) / scores.length;
}

function CalculateWeightedMeanAverage(criteria) {
  if (criteria.length === 0 || criteria.some((criterion) => criterion.meanScore === null)) return null;
  const totalWeight = criteria.reduce((sum, criterion) => sum + criterion.weight, 0);
  const weightedPoints = criteria.reduce((sum, criterion) => sum + criterion.weight * criterion.meanScore, 0);
  return RoundAverage(weightedPoints / totalWeight);
}

function IsPanelRevealed(panelSize, memberCount, fullyScoredCount) {
  if (panelSize <= PanelScoreLimits.SINGLE_INTERVIEWER_SIZE) return true;
  return memberCount >= panelSize && fullyScoredCount === memberCount;
}

function DescribeHiddenPanel(panelSize, memberCount, fullyScoredCount) {
  const waitingSeats = Math.max(panelSize, memberCount);
  return DecisionMessages.PANEL_HIDDEN_PREFIX + fullyScoredCount + ' of ' + waitingSeats + ' have scored.';
}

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
