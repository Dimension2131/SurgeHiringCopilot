'use strict';

const { Brand } = require('./Brand');

// I keep the words, limits and states behind the outcome message here, so they change in one place. The outcome
// message is what HR sends to a candidate after a final decision or a confirmed rejection.

// I name the paths that end in a message. REJECTED is a rejection the hiring manager confirmed in Phase 8c.
// NOT_SELECTED_FILLED goes to everyone still in the process when the last position is filled, and VACANCY_WITHDRAWN to
// everyone still in the process when the Project Leader withdraws the requisition (Phase 13d).
const OutcomeKinds = Object.freeze({
  HIRE: 'HIRE',
  NO_HIRE: 'NO_HIRE',
  REJECTED: 'REJECTED',
  NOT_SELECTED_FILLED: 'NOT_SELECTED_FILLED',
  VACANCY_WITHDRAWN: 'VACANCY_WITHDRAWN',
});

// I name the states of one outcome message. QUEUED, RUNNING and FAILED belong to the AI draft job; DRAFT means
// HR can now read, edit and send it; SENT means the candidate has been told.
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

// I mark where the candidate's name goes. The AI never sees the name, and HR never sees it on this page: my code
// swaps this marker for the name at the moment HR sends.
const CandidateNamePlaceholder = '{{CANDIDATE_NAME}}';

// I give the sender's sign-off. The draft job adds the greeting and this line around the AI's paragraph.
const OutcomeSignOff = 'Kind regards,\n' + Brand.teamName;

// I give the one wording of a rejection at screening. It gives no reason, and HR cannot edit it.
const FixedRejectionMessage = Object.freeze({
  SUBJECT: 'Your application for ',
  BODY: 'Dear ' + CandidateNamePlaceholder + ',\n\nThank you for applying. We have decided not to take your application further.\n\n' + OutcomeSignOff,
});

// I say what the candidate reads once an outcome is sent. HIRED is deliberately not "Offer stage": a hire decision
// does not mean an offer exists yet, and Phase 13c still checks the number of positions.
const HiredCandidateLabel = 'Decision made, HR will contact you';

// I say what each kind of outcome is called on HR's page.
const OutcomeKindLabels = Object.freeze({
  HIRE: 'Hire',
  NO_HIRE: 'No hire',
  REJECTED: 'Rejection confirmed at screening',
  NOT_SELECTED_FILLED: 'Position filled',
  VACANCY_WITHDRAWN: 'Vacancy withdrawn',
});

// I give the two kinds that are not a decision about the candidate their own wording once they are sent, because
// "Not selected for this role" would be wrong for a candidate whose vacancy was simply withdrawn.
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

// I describe, for the AI prompt, what each outcome paragraph must say and must not say.
const OutcomeInstructions = Object.freeze({
  HIRE: 'The hiring team has decided to move forward with the candidate. Say that the HR team will be in touch about the next steps. Do not mention salary, start date, contract terms or any offer.',
  NO_HIRE: 'The hiring team has decided not to take the application further after the interviews. Thank the candidate for their time and interest. Give no reasons, scores or feedback.',
  REJECTED: 'The hiring team has decided not to take the application further. Thank the candidate for applying. Give no reasons, scores or feedback.',
  NOT_SELECTED_FILLED: 'All the positions for this role have now been filled, so the application will not be taken further. Thank the candidate for their interest and time. Do not say anything about how the candidate compared with others. Give no reasons, scores or feedback.',
  VACANCY_WITHDRAWN: 'The company has withdrawn this vacancy, so the application will not be taken further. Thank the candidate for their interest and time and apologise for the inconvenience. Do not give a reason. Give no scores or feedback.',
});

// I put the greeting and the sign-off around the paragraph the AI (or mock mode) wrote, so every draft has the
// same shape and the name only ever comes from my code.
function ComposeOutcomeMessage(paragraph) {
  return 'Dear ' + CandidateNamePlaceholder + ',\n\n' + String(paragraph).trim() + '\n\n' + OutcomeSignOff;
}

// I keep the limits and words for saved message templates here. A template's subject and message follow the same limits
// as a message HR sends, so a template can always be applied and sent as it is.
const TemplateLimits = Object.freeze({
  NAME_MAX_CHARACTERS: 80,
});

const TemplateMessages = Object.freeze({
  NO_ACCESS: OutcomeMessages.NO_ACCESS,
  NOT_FOUND: 'That template was not found.',
  FIX_FIELDS: OutcomeMessages.FIX_FIELDS,
  NAME_REQUIRED: 'Give the template a name of 80 characters or fewer.',
  NAME_TAKEN: 'A template with that name already exists. Choose another name.',
  NOT_TEXT: OutcomeMessages.NOT_TEXT,
});

module.exports = { OutcomeKinds, OutcomeStatuses, OutcomeLimits, TemplateLimits, TemplateMessages, CandidateNamePlaceholder, OutcomeSignOff,
  FixedRejectionMessage, HiredCandidateLabel, OutcomeKindLabels, ClosureOutcomeLabels, OutcomeMessages, OutcomeInstructions, ComposeOutcomeMessage };
