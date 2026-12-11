'use strict';

const { InterviewerKinds } = require('./RequestWorkflow');

// These are the interview templates the app starts with. A template is a fixed list of phases that every
// shortlisted candidate for a role goes through, in order. The Project Leader picks one when asking for a hire.
//
// "seniority" ties a template to a level (the form only offers templates that fit the level chosen), and
// "jobRoleName" (left empty here) would tie one to a job role such as Software Engineering; a template with
// no job role fits every job role. Each phase also says who runs it (see InterviewerKinds in RequestWorkflow.js).
//
// Only the Intern template comes from the team's plan; the other three are starting points I suggested.
const DefaultInterviewTemplates = Object.freeze([
  {
    name: 'Intern',
    description: 'A light process for interns, with a small project so they can show how they work.',
    seniority: 'INTERN',
    jobRoleName: null,
    phases: [
      { name: 'HR chat', interviewerKind: InterviewerKinds.HR_RECRUITER, description: "A short conversation with HR about the candidate's interests, availability and expectations." },
      { name: 'Assignment project', interviewerKind: InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL, description: 'A small take-home project that shows how the candidate approaches a task.' },
      { name: 'General interview', interviewerKind: InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL, description: 'A relaxed interview with the team to talk through the project and see how the candidate fits.' },
    ],
  },
  {
    name: 'Junior',
    description: 'For early-career hires: a screen, a technical interview and a final conversation.',
    seniority: 'JUNIOR',
    jobRoleName: null,
    phases: [
      { name: 'HR chat', interviewerKind: InterviewerKinds.HR_RECRUITER, description: 'A short conversation with HR about experience, availability and expectations.' },
      { name: 'Technical interview', interviewerKind: InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL, description: "Questions that check the candidate's core skills against the skill list." },
      { name: 'Final interview', interviewerKind: InterviewerKinds.HIRING_MANAGER, description: 'A conversation with the hiring manager about fit and expectations.' },
    ],
  },
  {
    name: 'Senior',
    description: 'For experienced hires: adds a practical exercise before the final interview.',
    seniority: 'SENIOR',
    jobRoleName: null,
    phases: [
      { name: 'HR chat', interviewerKind: InterviewerKinds.HR_RECRUITER, description: 'A short conversation with HR about experience, availability and expectations.' },
      { name: 'Technical interview', interviewerKind: InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL, description: "A deeper look at the candidate's skills and past work." },
      { name: 'Practical exercise', interviewerKind: InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL, description: 'A realistic task or design discussion that shows how the candidate solves problems.' },
      { name: 'Final interview', interviewerKind: InterviewerKinds.HIRING_MANAGER, description: 'A conversation with the hiring manager about fit, ownership and expectations.' },
    ],
  },
  {
    name: 'Lead',
    description: 'For team leads: adds a leadership interview with the people the lead would work with.',
    seniority: 'LEAD',
    jobRoleName: null,
    phases: [
      { name: 'HR chat', interviewerKind: InterviewerKinds.HR_RECRUITER, description: 'A short conversation with HR about experience, availability and expectations.' },
      { name: 'Technical deep-dive', interviewerKind: InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL, description: "A detailed discussion of the candidate's technical decisions and past work." },
      { name: 'Leadership interview', interviewerKind: InterviewerKinds.SAME_JOB_ROLE_NEXT_LEVEL, description: 'A conversation about how the candidate leads, coaches and handles conflict.' },
      { name: 'Final interview', interviewerKind: InterviewerKinds.HIRING_MANAGER, description: 'A conversation with the hiring manager about fit, ownership and expectations.' },
    ],
  },
]);

module.exports = { DefaultInterviewTemplates };
