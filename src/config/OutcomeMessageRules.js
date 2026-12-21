'use strict';

const { Brand } = require('./Brand');


const OutcomeKinds = Object.freeze({
  HIRE: 'HIRE',
  NO_HIRE: 'NO_HIRE',
  REJECTED: 'REJECTED',
  NOT_SELECTED_FILLED: 'NOT_SELECTED_FILLED',
  VACANCY_WITHDRAWN: 'VACANCY_WITHDRAWN',
});

const OutcomeStatuses = Object.freeze({
  QUEUED: 'QUEUED',
  RUNNING: 'RUNNING',
  FAILED: 'FAILED',
  DRAFT: 'DRAFT',
  SENT: 'SENT',
});

const OutcomeLimits = Object.freeze({
  SUBJECT_MAX_CHARACTERS: 150,
  BODY_MIN_CHARACTERS: 20,
  BODY_MAX_CHARACTERS: 3000,
  AI_PARAGRAPH_MIN_CHARACTERS: 40,
  AI_PARAGRAPH_MAX_CHARACTERS: 1500,
  LIST_MAX_ROWS: 200,
});

const CandidateNamePlaceholder = '{{CANDIDATE_NAME}}';
const JobTitlePlaceholder = '{{JOB_TITLE}}';

const OutcomeSignOff = 'Kind regards,\n' + Brand.teamName;

const FixedRejectionMessage = Object.freeze({
  SUBJECT: 'Your application for ' + JobTitlePlaceholder,
  BODY: 'Dear ' + CandidateNamePlaceholder + ',\n\nThank you for applying for the ' + JobTitlePlaceholder + ' role. We have decided not to take your application further.\n\n' + OutcomeSignOff,
});

const HiredCandidateLabel = 'Decision made, HR will contact you';

const OutcomeKindLabels = Object.freeze({
  HIRE: 'Hire',
  NO_HIRE: 'No hire',
  REJECTED: 'Rejection confirmed at screening',
  NOT_SELECTED_FILLED: 'Position filled',
  VACANCY_WITHDRAWN: 'Vacancy withdrawn',
});

const ClosureOutcomeLabels = Object.freeze({
  NOT_SELECTED_FILLED: 'This position has been filled',
  VACANCY_WITHDRAWN: 'This vacancy was withdrawn',
});

const OutcomeMessages = Object.freeze({
  NO_ACCESS: "You don't have access to that.",
  NOT_FOUND: 'That outcome message was not found.',
  FIX_FIELDS: 'Please fix the highlighted fields.',
  SUBJECT_REQUIRED: 'Write a subject of 150 characters or fewer.',
  BODY_LENGTH: 'The message must be between 20 and 3000 characters.',
  NOT_TEXT: 'The subject and message must be text.',
  NOT_A_DRAFT: 'This message is not ready to send, or it was already sent.',
  NOT_FAILED: 'Only a draft that failed can be drafted again.',
  OUTCOME_CHANGED: 'This application changed, so nothing was sent. Refresh the list.',
  WITHDRAWN: 'The hiring manager withdrew this decision, so there is nothing to send.',
});

const OutcomeInstructions = Object.freeze({
  HIRE: 'The hiring team has decided to move forward with the candidate. Say that the HR team will be in touch about the next steps. Do not mention salary, start date, contract terms or any offer.',
  NO_HIRE: 'The hiring team has decided not to take the application further after the interviews. Thank the candidate for their time and interest. Give no reasons, scores or feedback.',
  REJECTED: 'The hiring team has decided not to take the application further. Thank the candidate for applying. Give no reasons, scores or feedback.',
  NOT_SELECTED_FILLED: 'All the positions for this role have now been filled, so the application will not be taken further. Thank the candidate for their interest and time. Do not say anything about how the candidate compared with others. Give no reasons, scores or feedback.',
  VACANCY_WITHDRAWN: 'The company has withdrawn this vacancy, so the application will not be taken further. Thank the candidate for their interest and time and apologise for the inconvenience. Do not give a reason. Give no scores or feedback.',
});

function ComposeOutcomeMessage(paragraph) {
  return 'Dear ' + CandidateNamePlaceholder + ',\n\n' + String(paragraph).trim() + '\n\n' + OutcomeSignOff;
}

const TemplateLimits = Object.freeze({
  NAME_MAX_CHARACTERS: 80,
});

const TemplateKinds = Object.freeze({
  GENERAL: 'GENERAL',
  HIRE: OutcomeKinds.HIRE,
  NO_HIRE: OutcomeKinds.NO_HIRE,
  NOT_SELECTED_FILLED: OutcomeKinds.NOT_SELECTED_FILLED,
  VACANCY_WITHDRAWN: OutcomeKinds.VACANCY_WITHDRAWN,
});

const TemplateKindLabels = Object.freeze({
  GENERAL: 'General (any outcome)',
  HIRE: 'Hire',
  NO_HIRE: 'No hire',
  NOT_SELECTED_FILLED: 'Position filled',
  VACANCY_WITHDRAWN: 'Vacancy withdrawn',
});

const TemplateMessages = Object.freeze({
  KIND_INVALID: 'Choose which outcome this template is for.',
  NO_ACCESS: OutcomeMessages.NO_ACCESS,
  NOT_FOUND: 'That template was not found.',
  FIX_FIELDS: OutcomeMessages.FIX_FIELDS,
  NAME_REQUIRED: 'Give the template a name of 80 characters or fewer.',
  NAME_TAKEN: 'A template with that name already exists. Choose another name.',
  NOT_TEXT: OutcomeMessages.NOT_TEXT,
});

module.exports = { OutcomeKinds, OutcomeStatuses, OutcomeLimits, TemplateLimits, TemplateKinds, TemplateKindLabels, TemplateMessages, CandidateNamePlaceholder, JobTitlePlaceholder, OutcomeSignOff,
  FixedRejectionMessage, HiredCandidateLabel, OutcomeKindLabels, ClosureOutcomeLabels, OutcomeMessages, OutcomeInstructions, ComposeOutcomeMessage };
