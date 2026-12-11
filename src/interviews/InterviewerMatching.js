'use strict';

const { SeniorityLadder } = require('../config/RequestWorkflow');

// I work out which seniority level should interview someone hired at a given level: the next level up
// the ladder (an Intern is interviewed by a Junior, a Junior by a Senior, a Senior by a Lead). The top level
// has nobody above it, so a Lead is interviewed by other Leads. For a level I do not know I return null.
function FindInterviewerLevel(candidateSeniority) {
  const position = SeniorityLadder.indexOf(candidateSeniority);
  if (position === -1) {
    return null;
  }
  return SeniorityLadder[Math.min(position + 1, SeniorityLadder.length - 1)];
}

// I pick the interviewers for a candidate from a list of interviewers who all work in the right job role.
// I start at the level one above the candidate. If nobody works at that level I move up to the next level,
// and so on, so a candidate is never left without an interviewer just because the exact "next most
// qualified" level is empty. I return the level I settled on and the people at that level (an empty list
// if nobody at or above the target level is set up).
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
