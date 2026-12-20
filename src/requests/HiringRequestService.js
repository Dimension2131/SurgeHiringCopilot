'use strict';

const { RoleLabels } = require('../config/Roles');
const {
  RequestStatuses, StatusLabels, ReasonLabels, SeniorityLabels, WorkArrangementLabels, InterviewerKinds,
  ReviewSteps, OwnerEditableStatuses, WithdrawableStatuses, CanTakeStep,
} = require('../config/RequestWorkflow');
const { FindInterviewerLevel, PickInterviewersForCandidate } = require('../interviews/InterviewerMatching');
const {
  CanCreateRequests, CanSeeAllRequests, CanReviewRequests, CanOpenRequestsPage,
} = require('../config/RequestPermissions');
const { ValidateHiringRequest, ValidateComment } = require('../util/RequestValidation');

// I give the one wording for a refused manual skill edit, so the server and the page say the same thing.
const SkillEditingOffMessage = 'Manual skill editing is turned off. You can still regenerate the skill list.';

// I build the short, human-friendly code shown for a requisition, like REQ-0007, from its database id.
function FormatReference(id) {
  return 'REQ-' + String(id).padStart(4, '0');
}

// SQLite stores times as "2026-11-25 14:03:00" (UTC). I turn them into proper ISO times ("...T14:03:00Z")
// so the browser knows they are UTC and can show them in the visitor's own time zone.
function ToIsoTimestamp(text) {
  return text ? text.replace(' ', 'T') + 'Z' : null;
}

// I build the standard "no" answer the routes understand: an HTTP status, a message and optional per-field
// messages. Using one shape for every refusal keeps the routes very short.
function Refuse(status, error, fields) {
  return { ok: false, status, error, fields: fields || undefined };
}

// I give the standard answer for a requisition that does not exist OR that this person is not allowed to
// know exists. I use the same answer for both, so nobody can find out which requisition numbers exist by
// trying them.
function RefuseNotFound() {
  return Refuse(404, "That job requisition doesn't exist.");
}

// I give the standard answer when the role is not allowed to do something at all.
function RefuseNoAccess() {
  return Refuse(403, "You don't have access to do that.");
}

// I give the standard answer when two people acted at the same moment and the requisition is no longer how
// the caller saw it.
function RefuseChanged() {
  return Refuse(409, 'Someone has just updated this job requisition. Please reload the page and try again.');
}

// I check the note that goes with an action. When the note is required and missing, "missingMessage" says
// why it is needed (the shared validation only has a general message). I return { ok, value } or a refusal.
function ReadNote(value, isRequired, missingMessage) {
  const note = ValidateComment(value, isRequired);
  if (note.ok) {
    return note;
  }
  const isMissing = value === undefined || value === null || (typeof value === 'string' && value.trim() === '');
  const message = isMissing && missingMessage ? missingMessage : note.error;
  return Refuse(400, message, { comment: message });
}

// I tell whether an edit really changes a saved requisition. Both sides have been cleaned by the same form
// validation, so extra spaces or Windows line endings alone do not count as a change.
function HasRequestChanged(row, values) {
  return Object.keys(values).some((field) => values[field] !== row[field]);
}

const { ReadPanelSizes } = require('./PanelSizes');

// I build the short version of a requisition used in the list (no job description text), with friendly
// labels next to each code so the browser never has to translate them.
function ToRequestSummary(row) {
  return {
    id: row.id,
    reference: FormatReference(row.id),
    jobTitle: row.jobTitle,
    positions: row.positions,
    reason: row.reason,
    reasonLabel: ReasonLabels[row.reason],
    seniority: row.seniority,
    seniorityLabel: SeniorityLabels[row.seniority],
    location: row.location,
    workArrangement: row.workArrangement,
    workArrangementLabel: WorkArrangementLabels[row.workArrangement],
    jobRoleId: row.jobRoleId,
    jobRoleName: row.jobRoleName,
    hiringManagerId: row.hiringManagerId,
    hiringManagerName: row.hiringManagerName,
    hiringManagerIsRequester: row.hiringManagerId === row.requestedBy,
    targetStartDate: row.targetStartDate,
    templateId: row.templateId,
    templateName: row.templateName,
    panelSizes: JSON.parse(row.panelSizes || '{}'),
    status: row.status,
    statusLabel: StatusLabels[row.status],
    requesterName: row.requesterName,
    createdAt: ToIsoTimestamp(row.createdAt),
    updatedAt: ToIsoTimestamp(row.updatedAt),
  };
}

// I build one line of the history shown on the detail page, with the person's role and the status names
// already written out in words.
function ToHistoryEntry(event) {
  return {
    eventType: event.eventType,
    actorName: event.actorName,
    actorRoleLabel: RoleLabels[event.actorRole],
    fromStatusLabel: StatusLabels[event.fromStatus] || null,
    toStatusLabel: StatusLabels[event.toStatus] || null,
    comment: event.comment,
    createdAt: ToIsoTimestamp(event.createdAt),
  };
}

// I describe each interview phase of a requisition in plain words, including who runs it. HR and
// hiring-manager phases are fixed. For a phase run by "the same job role, one level up", I look up the
// interviewers who work in the requisition's job role and pick the level above the candidate (moving up if
// nobody is at that level), so HR can see who would be asked. A note explains when the level had to move
// up or nobody is set up yet.
function DescribePhases(phases, row, interviewerStore) {
  const targetLevel = FindInterviewerLevel(row.seniority);
  const match = PickInterviewersForCandidate(interviewerStore.ListByJobRole(row.jobRoleId), row.seniority);

  return phases.map((phase) => {
    const description = {
      position: phase.position,
      name: phase.name,
      description: phase.description,
      interviewerKind: phase.interviewerKind,
      runBy: '',
      people: [],
      note: null,
    };
    if (phase.interviewerKind === InterviewerKinds.HR_RECRUITER) {
      description.runBy = 'HR recruiter';
    } else if (phase.interviewerKind === InterviewerKinds.PROJECT_LEAD) {
      description.runBy = 'Hiring manager';
    } else {
      description.panelSize = JSON.parse(row.panelSizes || '{}')[phase.position] || 1;
      description.runBy = SeniorityLabels[match.level || targetLevel] + ' ' + row.jobRoleName + ' interviewer';
      description.people = match.people.map((person) => person.displayName);
      if (match.people.length === 0) {
        description.note = 'No ' + row.jobRoleName + ' interviewer is set up at or above the ' + SeniorityLabels[targetLevel] + ' level yet.';
      } else if (match.level !== targetLevel) {
        description.note = 'Nobody is set up at the ' + SeniorityLabels[targetLevel] + ' level yet, so this moves up to ' + SeniorityLabels[match.level] + '.';
      }
    }
    return description;
  });
}

// I bundle the rules for job requisitions (who may see, create, edit and review, and what each step does).
// The routes call this and know nothing about SQL, and the rules here know nothing about web requests,
// which keeps each part easy to explain and to change. I also need the job role, template and interviewer
// stores, because every requisition must point at a real job role and a template that fits it.
// "hiringManagerStore" is optional too: without it nobody can be named as hiring manager, and every requisition
// keeps its Project Leader as the default. "onWithdrawn" is optional: a later phase passes a function that
// closes the vacancy and messages candidates.
// "hrSkillEditEnabled" says whether HR may edit the skill list by hand (HR_SKILL_EDIT_ENABLED). It is off unless the caller
// turns it on, and regenerating or retrying generation never depends on it.
function CreateHiringRequestService({ requestStore, templateStore, jobRoleStore, interviewerStore, hiringManagerStore, aiStore, skillQueue, logger, onWithdrawn, hrSkillEditEnabled = false }) {
  // I check the job role and interview template a requisition names. The form validation can only see that
  // they are numbers; here I check they are real and still on offer, and that the template actually fits the
  // seniority and job role chosen (a template tied to the Intern level cannot go with a Senior hire). I return
  // an object of messages keyed by field name, empty when everything is fine.
  function CheckJobRoleAndTemplate(values) {
    const errors = {};
    if (!jobRoleStore.FindActiveById(values.jobRoleId)) {
      errors.jobRoleId = 'Please choose one of the job roles in the list.';
    }
    const template = templateStore.FindActiveById(values.templateId);
    if (!template) {
      errors.templateId = 'Please choose one of the interview templates in the list.';
    } else if ((template.seniority && template.seniority !== values.seniority) ||
      (template.jobRoleId && template.jobRoleId !== values.jobRoleId)) {
      errors.templateId = "That interview template isn't meant for this seniority or job role. Please choose another.";
    }
    return errors;
  }

  // I check which hiring manager a requisition gets. With none named, or the Project Leader naming themselves,
  // the Project Leader is the hiring manager. Anyone else must be an active Project Leader of the same job role.
  // I add the panel sizes to the checked values. The template has already been checked when I am called.
  function CheckPanelSizes(body, values) {
    const read = ReadPanelSizes(body.panelSizes, templateStore.ListPhases(values.templateId));
    if (!read.ok) return { panelSizes: read.error };
    values.panelSizes = read.text;
    return {};
  }

  // I put the answer into values.hiringManagerId (my own copy from the validation) and return any field error.
  function CheckHiringManager(user, values) {
    if (values.hiringManagerId === null || values.hiringManagerId === user.id) {
      values.hiringManagerId = user.id;
      return {};
    }
    if (!hiringManagerStore || !hiringManagerStore.FindActiveById(values.hiringManagerId, values.jobRoleId)) {
      return { hiringManagerId: 'Please choose one of the hiring managers in the list.' };
    }
    return {};
  }

  // I decide whether this person may see this requisition: HR and management see all of them; a Project
  // Leader sees the ones they wrote and the ones that name them as hiring manager.
  function CanUserSeeRequest(user, row) {
    if (CanSeeAllRequests(user.role)) {
      return true;
    }
    return CanCreateRequests(user.role) && (row.requestedBy === user.id || row.hiringManagerId === user.id);
  }

  // I work out what this person can do with this requisition right now, so the page only offers real
  // actions. The server checks the same rules again whenever someone actually tries to do one of them. HR has
  // no approve, decline or job description edit: only send back or proceed, and only while in review.
  // "startsReviewOnOpen" tells the page to move a submitted requisition to In review as HR opens it.
  function DescribeAllowedActions(user, row) {
    const isOwner = CanCreateRequests(user.role) && row.requestedBy === user.id;
    const canReview = CanReviewRequests(user.role);
    return {
      canEdit: isOwner && OwnerEditableStatuses.includes(row.status),
      canWithdraw: isOwner && WithdrawableStatuses.includes(row.status),
      startsReviewOnOpen: canReview && CanTakeStep('START_REVIEW', row.status),
      canSendBack: canReview && CanTakeStep('SEND_BACK', row.status),
      canProceed: canReview && CanTakeStep('PROCEED', row.status),
    };
  }

  // I list the requisitions this person is allowed to see, newest activity first.
  function ListRequestsFor(user) {
    if (!CanOpenRequestsPage(user.role)) {
      return RefuseNoAccess();
    }
    const rows = CanSeeAllRequests(user.role) ? requestStore.ListAll() : requestStore.ListByOwnerOrHiringManager(user.id);
    return { ok: true, requests: rows.map(ToRequestSummary) };
  }

  // I return one requisition in full (descriptions, history and what this person may do next). A requisition
  // the person may not see is reported as "not found", exactly like one that does not exist.
  function GetRequestFor(user, id) {
    if (!CanOpenRequestsPage(user.role)) {
      return RefuseNoAccess();
    }
    const row = requestStore.FindById(id);
    if (!row || !CanUserSeeRequest(user, row)) {
      return RefuseNotFound();
    }
    return {
      ok: true,
      request: Object.assign(ToRequestSummary(row), {
        jobDescription: row.jobDescription,
        originalDescription: row.originalDescription,
        descriptionWasEdited: row.jobDescription !== row.originalDescription,
      }),
      phases: DescribePhases(templateStore.ListPhases(row.templateId), row, interviewerStore),
      history: requestStore.ListEvents(id).map(ToHistoryEntry),
      skills: CanReviewRequests(user.role) && aiStore ? aiStore.ListSkills(id) : [],
      aiJob: CanReviewRequests(user.role) && aiStore ? aiStore.LatestJob(id) : null,
      canManageSkills: CanReviewRequests(user.role),
      canEditSkills: CanReviewRequests(user.role) && hrSkillEditEnabled === true && row.status === RequestStatuses.REQUIREMENTS_REVIEW,
      // The page reads this to show or hide the manual-edit controls; SaveSkills enforces it on the server.
      skillEditingEnabled: CanReviewRequests(user.role) && hrSkillEditEnabled === true,
      allowedActions: DescribeAllowedActions(user, row),
    };
  }

  // I create a new job requisition for a Project Leader. I validate the form on the server, then save it with
  // the status SUBMITTED. Nobody else can create requisitions.
  function SubmitRequest(user, body) {
    if (!CanCreateRequests(user.role)) {
      return RefuseNoAccess();
    }
    const checked = ValidateHiringRequest(body);
    if (!checked.ok) {
      return Refuse(400, 'Please check the details and try again.', checked.errors);
    }
    const choiceErrors = Object.assign(CheckJobRoleAndTemplate(checked.values), CheckHiringManager(user, checked.values));
    if (!choiceErrors.templateId) Object.assign(choiceErrors, CheckPanelSizes(body, checked.values));
    if (Object.keys(choiceErrors).length > 0) {
      return Refuse(400, 'Please check the details and try again.', choiceErrors);
    }
    const saved = requestStore.CreateRequest(user.id, checked.values);
    logger.LogInfo('Hiring request ' + FormatReference(saved.id) + ' submitted by "' + user.username + '"');
    return { ok: true, id: saved.id, reference: FormatReference(saved.id) };
  }

  // I list the hiring managers a Project Leader can name on the requisition form. Only Project Leaders may ask.
  function ListHiringManagerChoices(user) {
    if (!CanCreateRequests(user.role)) {
      return RefuseNoAccess();
    }
    const leads = hiringManagerStore ? hiringManagerStore.ListActive() : [];
    // The person asking is already the default choice, so I leave them out of the list.
    return { ok: true, hiringManagers: leads.filter((lead) => lead.id !== user.id) };
  }

  // I let a Project Leader change their own requisition while it is still SUBMITTED or has been sent back
  // (NEEDS_INFO). Editing a sent-back requisition resubmits it, so HR sees it again. Once HR has opened it, it
  // is locked unless HR sends it back.
  function EditOwnRequest(user, id, body) {
    if (!CanCreateRequests(user.role)) {
      return RefuseNoAccess();
    }
    const row = requestStore.FindById(id);
    if (!row || row.requestedBy !== user.id) {
      return RefuseNotFound();
    }
    if (!OwnerEditableStatuses.includes(row.status)) {
      return Refuse(409, 'This job requisition is ' + StatusLabels[row.status].toLowerCase() + ", so it can't be edited any more.");
    }

    const checked = ValidateHiringRequest(body);
    const note = ValidateComment(body.comment, false);
    if (!checked.ok || !note.ok) {
      const errors = Object.assign({}, checked.ok ? {} : checked.errors, note.ok ? {} : { comment: note.error });
      return Refuse(400, 'Please check the details and try again.', errors);
    }

    const choiceErrors = Object.assign(CheckJobRoleAndTemplate(checked.values), CheckHiringManager(user, checked.values));
    if (!choiceErrors.templateId) Object.assign(choiceErrors, CheckPanelSizes(body, checked.values));
    if (Object.keys(choiceErrors).length > 0) {
      return Refuse(400, 'Please check the details and try again.', choiceErrors);
    }

    const resubmitting = row.status === RequestStatuses.NEEDS_INFO;
    // HR sent this back for a reason, so I refuse to return it exactly as it was. A note alone is not a change.
    if (resubmitting && !HasRequestChanged(row, checked.values)) {
      return Refuse(409, 'Nothing has changed since HR sent this back');
    }
    const result = requestStore.UpdateOwnedRequest({
      id,
      actorId: user.id,
      expectedStatus: row.status,
      newStatus: resubmitting ? RequestStatuses.SUBMITTED : row.status,
      eventType: resubmitting ? 'RESUBMITTED' : 'EDITED',
      values: checked.values,
      comment: note.value,
    });
    if (!result.ok) {
      return RefuseChanged();
    }
    logger.LogInfo('Hiring request ' + FormatReference(id) + (resubmitting ? ' resubmitted' : ' edited') + ' by "' + user.username + '"');
    return { ok: true };
  }

  // I run one of HR's review steps (START_REVIEW, SEND_BACK or PROCEED, see RequestWorkflow.js) on a
  // requisition. The step must be allowed from the current status; a note is required for sending back and
  // optional for proceeding. START_REVIEW takes no note and is quietly accepted if the requisition is already
  // in review, so two HR people opening it at once both just see it in review.
  function TakeReviewStep(user, id, stepName, body) {
    if (!CanReviewRequests(user.role)) {
      return RefuseNoAccess();
    }
    const row = requestStore.FindById(id);
    if (!row) {
      return RefuseNotFound();
    }
    const step = ReviewSteps[stepName];
    if (stepName === 'START_REVIEW' && row.status === step.to) {
      return { ok: true };
    }
    if (!CanTakeStep(stepName, row.status)) {
      return Refuse(409, 'This job requisition is ' + StatusLabels[row.status].toLowerCase() + ", so that step isn't possible right now.");
    }

    let comment = null;
    if (stepName !== 'START_REVIEW') {
      const note = ReadNote((body || {}).comment, step.noteRequired,
        'Please add a note saying what the Project Leader needs to add or change.');
      if (!note.ok) {
        return note;
      }
      comment = note.value;
    }

    const result = requestStore.ChangeStatus({
      id, actorId: user.id, expectedStatus: row.status, newStatus: step.to, comment, eventType: step.eventType,
    });
    if (!result.ok) {
      return RefuseChanged();
    }
    logger.LogInfo(FormatReference(id) + ' ' + step.eventType.toLowerCase().replace('_', ' ') + ' (' + row.status + ' to ' + step.to + ') by "' + user.username + '"');
    return { ok: true };
  }

  // I let HR open a submitted requisition: it moves to In review on its own.
  function StartReview(user, id) {
    return TakeReviewStep(user, id, 'START_REVIEW', null);
  }

  // I let HR send a requisition back to the Project Leader with a required note (status Needs more information).
  function SendBack(user, id, body) {
    return TakeReviewStep(user, id, 'SEND_BACK', body);
  }

  // I let HR say there is enough to work with and move the requisition on to requirements analysis.
  function ProceedToAnalysis(user, id, body) {
    const result = TakeReviewStep(user, id, 'PROCEED', body);
    if (!result.ok || !skillQueue || !aiStore) return result;
    try {
      const jobId = skillQueue.Enqueue(id, user.id, 'INITIAL_SKILLS');
      return { ok: true, jobId, message: 'Requirements analysis has started. The skill list will appear when generation finishes.' };
    } catch (error) {
      logger.LogError('Could not queue skill generation for requisition ' + id + ': ' + error.message);
      return Refuse(409, 'A skill-generation job is already active. Please refresh the job requisition.');
    }
  }

  // I let HR save the complete edited list, checking every name, category and 1–5 weight on the server.
  function SaveSkills(user, id, body) {
    if (!CanReviewRequests(user.role)) return RefuseNoAccess();
    // The switch is checked before anything is read, so no one gets a different answer by guessing ids or statuses.
    if (hrSkillEditEnabled !== true) return Refuse(403, SkillEditingOffMessage);
    const row = requestStore.FindById(id);
    if (!row) return RefuseNotFound();
    if (row.status !== RequestStatuses.REQUIREMENTS_REVIEW) return Refuse(409, 'Skills can only be edited during requirements review.');
    const skills = body && body.skills;
    if (!Array.isArray(skills) || skills.length < 1 || skills.length > 40) return Refuse(400, 'Add between 1 and 40 skills.');
    const seen = new Set();
    const clean = [];
    for (const skill of skills) {
      if (!skill || typeof skill.name !== 'string' || !skill.name.trim() || skill.name.trim().length > 100 ||
        !['MUST_HAVE', 'NICE_TO_HAVE'].includes(skill.category) || !Number.isInteger(skill.weight) || skill.weight < 1 || skill.weight > 5) {
        return Refuse(400, 'Each skill needs a name, a must-have or nice-to-have category, and a weight from 1 to 5.');
      }
      const key = skill.category + ':' + skill.name.trim().toLowerCase();
      if (seen.has(key)) return Refuse(400, 'A skill cannot appear twice in the same category.');
      seen.add(key);
      clean.push({ name: skill.name.trim(), category: skill.category, weight: skill.weight });
    }
    const saved = aiStore.ReplaceSkills(id, clean, RequestStatuses.REQUIREMENTS_REVIEW);
    if (!saved.ok) return RefuseChanged();
    logger.LogInfo('HR saved ' + clean.length + ' skills for requisition ' + FormatReference(id) + '.');
    return { ok: true, skills: aiStore.ListSkills(id) };
  }

  // I queue a full replacement generation; the existing HR-edited list stays in place until the new list succeeds.
  function RegenerateSkills(user, id) {
    if (!CanReviewRequests(user.role)) return RefuseNoAccess();
    const row = requestStore.FindById(id);
    if (!row) return RefuseNotFound();
    if (row.status !== RequestStatuses.REQUIREMENTS_REVIEW) return Refuse(409, 'Skills can only be regenerated during requirements review.');
    if (!skillQueue || !aiStore) return Refuse(503, 'AI skill generation is not available.');
    try {
      const jobId = skillQueue.Enqueue(id, user.id, 'REGENERATE_SKILLS');
      return { ok: true, jobId, message: 'A new skill list is being generated. Your current edits remain until it succeeds.' };
    } catch (error) {
      return Refuse(409, 'A skill-generation job is already active. Please wait for it to finish.');
    }
  }

  // I let HR retry an initial generation that exhausted its provider retries while the requisition stays in analysis.
  function RetrySkills(user, id) {
    if (!CanReviewRequests(user.role)) return RefuseNoAccess();
    const row = requestStore.FindById(id);
    if (!row) return RefuseNotFound();
    const latest = aiStore && aiStore.LatestJob(id);
    if (row.status !== RequestStatuses.REQUIREMENTS_ANALYSIS || (latest && latest.status !== 'FAILED')) {
      return Refuse(409, 'There is no failed skill-generation job to retry.');
    }
    try {
      const jobId = skillQueue.Enqueue(id, user.id, 'INITIAL_SKILLS');
      return { ok: true, jobId, message: 'Skill generation has been queued again.' };
    } catch (error) {
      return Refuse(409, 'A skill-generation job is already active. Please wait for it to finish.');
    }
  }

  // I call this after a requisition is withdrawn. Withdrawing must close its vacancy and send every active
  // candidate an outcome message; vacancies and candidates only arrive in later phases (5 and 13), so for now
  // this only logs. Later phases replace it through the "onWithdrawn" option of the service.
  function NoticeWithdrawal(id) {
    logger.LogInfo(FormatReference(id) + ' withdrawn: no vacancy or candidates to close yet.');
  }

  // I let the Project Leader who owns a requisition withdraw it, with a required reason, from any status
  // before Filled. Withdrawn is final.
  function WithdrawRequest(user, id, body) {
    if (!CanCreateRequests(user.role)) {
      return RefuseNoAccess();
    }
    const row = requestStore.FindById(id);
    if (!row || row.requestedBy !== user.id) {
      return RefuseNotFound();
    }
    if (!WithdrawableStatuses.includes(row.status)) {
      return Refuse(409, 'This job requisition is ' + StatusLabels[row.status].toLowerCase() + ", so it can't be withdrawn.");
    }
    const note = ReadNote((body || {}).comment, true, 'Please give a short reason for withdrawing this job requisition.');
    if (!note.ok) {
      return note;
    }
    const result = requestStore.ChangeStatus({
      id, actorId: user.id, expectedStatus: row.status, newStatus: RequestStatuses.WITHDRAWN, comment: note.value, eventType: 'WITHDRAWN',
    });
    if (!result.ok) {
      return RefuseChanged();
    }
    logger.LogInfo(FormatReference(id) + ' withdrawn from ' + row.status + ' by "' + user.username + '"');
    (onWithdrawn || NoticeWithdrawal)(id);
    return { ok: true };
  }

  return {
    ListRequestsFor,
    GetRequestFor,
    SubmitRequest,
    ListHiringManagerChoices,
    EditOwnRequest,
    StartReview,
    SendBack,
    ProceedToAnalysis,
    SaveSkills,
    RegenerateSkills,
    RetrySkills,
    WithdrawRequest,
  };
}

module.exports = { CreateHiringRequestService };
