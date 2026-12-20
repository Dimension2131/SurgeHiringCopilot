'use strict';

const { SeniorityLadder } = require('../config/RequestWorkflow');

function FindInterviewerLevel(candidateSeniority) {
  const position = SeniorityLadder.indexOf(candidateSeniority);
  if (position === -1) {
    return null;
  }
  return SeniorityLadder[Math.min(position + 1, SeniorityLadder.length - 1)];
}

function PickInterviewersForCandidate(interviewers, candidateSeniority) {
  const targetLevel = FindInterviewerLevel(candidateSeniority);
  if (targetLevel === null) {
    return { level: null, people: [] };
  }
  for (let position = SeniorityLadder.indexOf(targetLevel); position < SeniorityLadder.length; position += 1) {
    const level = SeniorityLadder[position];
    const people = interviewers.filter((interviewer) => interviewer.seniority === level);
    if (people.length > 0) {
      return { level, people };
    }
  }
  return { level: targetLevel, people: [] };
}

module.exports = { FindInterviewerLevel, PickInterviewersForCandidate };
