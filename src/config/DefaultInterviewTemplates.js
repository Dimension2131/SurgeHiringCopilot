'use strict';

const { InterviewerKinds } = require('./RequestWorkflow');
const { CriteriaSetCodes } = require('./InterviewCriteriaSets');

// These are the interview templates the app keeps in step with. A template is a fixed list of phases that every
// shortlisted candidate for a role goes through, in order, after the CV screening (which is the app's own first
// stage and is not a template phase). The Project Leader picks one when asking for a hire.
//
// "seniority" ties a template to a level, and "jobRoleName" (left empty here) would tie one to a job role; a
// template with no job role fits every job role. Each phase says who runs it (see InterviewerKinds in
// RequestWorkflow.js) and which criteria sets it scores. A phase with no sets is not scored: that is the HR chat
// and the final interview with the Project Lead. A set can list "criterionNames" to score only part of it.
// The phases follow the table in Part B of the master file.
function WholeSet(code) {
  return { code, criterionNames: [] };
}

function PartOfSet(code, criterionNames) {
  return { code, criterionNames };
}

const HrChatPhase = Object.freeze({
  name: 'HR chat',
  interviewerKind: InterviewerKinds.HR_RECRUITER,
  description: "A short conversation with HR about the candidate's availability, expectations and career goals.",
  criteriaSets: [],
});

const DefaultInterviewTemplates = Object.freeze([
  {
    name: 'Intern',
    description: 'A light process for interns: an HR chat, a practical assessment and a general interview.',
    seniority: 'INTERN',
    jobRoleName: null,
    phases: [
      HrChatPhase,
      { name: 'Technical and practical assessment', interviewerKind: InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL, description: 'A small practical task that shows how the candidate approaches the work, scored on the skills.', criteriaSets: [WholeSet(CriteriaSetCodes.SKILLS)] },
      { name: 'General interview', interviewerKind: InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL, description: 'A relaxed interview that talks through the task and looks at how the candidate works with others.', criteriaSets: [WholeSet(CriteriaSetCodes.GENERAL)] },
    ],
  },
  {
    name: 'Junior',
    description: 'For early-career hires: an HR chat, a technical assessment and a technical and behavioral interview.',
    seniority: 'JUNIOR',
    jobRoleName: null,
    phases: [
      HrChatPhase,
      { name: 'Technical assessment', interviewerKind: InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL, description: "A task or questions that check the candidate's core skills against the skill list.", criteriaSets: [WholeSet(CriteriaSetCodes.SKILLS)] },
      { name: 'Technical and behavioral interview', interviewerKind: InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL, description: 'A conversation about the skills and about how the candidate behaves in a team.', criteriaSets: [WholeSet(CriteriaSetCodes.SKILLS), WholeSet(CriteriaSetCodes.GENERAL)] },
    ],
  },
  {
    name: 'Senior',
    description: 'For experienced hires: a deeper assessment, a code review session, a competency interview and a final management interview.',
    seniority: 'SENIOR',
    jobRoleName: null,
    phases: [
      HrChatPhase,
      { name: 'Advanced technical assessment', interviewerKind: InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL, description: 'A demanding technical task that also looks at design and ownership.', criteriaSets: [WholeSet(CriteriaSetCodes.SKILLS), WholeSet(CriteriaSetCodes.DESIGN_OWNERSHIP)] },
      { name: 'Code review and mentoring session', interviewerKind: InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL, description: 'The candidate reviews code and explains it as they would to a teammate.', criteriaSets: [WholeSet(CriteriaSetCodes.SKILLS), PartOfSet(CriteriaSetCodes.GENERAL, ['Communication', 'Teamwork'])] },
      { name: 'Technical and competency interview', interviewerKind: InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL, description: 'A conversation about ownership and decision-making, and about the general criteria.', criteriaSets: [PartOfSet(CriteriaSetCodes.DESIGN_OWNERSHIP, ['Ownership', 'Decision-making']), WholeSet(CriteriaSetCodes.GENERAL)] },
      { name: 'Final management interview', interviewerKind: InterviewerKinds.PROJECT_LEAD, description: 'A conversation with the Project Lead about fit, ownership and expectations. It is tracked but not scored.', criteriaSets: [] },
    ],
  },
  {
    name: 'Lead',
    description: 'For team leads: a technical leadership assessment, a leadership interview, a management case study and a final interview.',
    seniority: 'LEAD',
    jobRoleName: null,
    phases: [
      HrChatPhase,
      { name: 'Technical leadership assessment', interviewerKind: InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL, description: "A technical task that looks at the candidate's skills and architecture.", criteriaSets: [WholeSet(CriteriaSetCodes.SKILLS), PartOfSet(CriteriaSetCodes.DESIGN_OWNERSHIP, ['Architecture'])] },
      { name: 'Leadership and behavioral interview', interviewerKind: InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL, description: 'A conversation about how the candidate leads, coaches and handles conflict.', criteriaSets: [WholeSet(CriteriaSetCodes.LEADERSHIP)] },
      { name: 'Management case study', interviewerKind: InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL, description: 'A case about planning, delivery, risk and trade-offs.', criteriaSets: [WholeSet(CriteriaSetCodes.DELIVERY_RISK)] },
      { name: 'Final interview', interviewerKind: InterviewerKinds.PROJECT_LEAD, description: 'A conversation with the Project Lead about fit, ownership and expectations. It is tracked but not scored.', criteriaSets: [] },
    ],
  },
]);

module.exports = { DefaultInterviewTemplates };
