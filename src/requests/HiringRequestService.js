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

const SkillEditingOffMessage = 'Manual skill editing is turned off. You can still regenerate the skill list.';

function FormatReference(id) {
  return 'REQ-' + String(id).padStart(4, '0');
}

function ToIsoTimestamp(text) {
  return text ? text.replace(' ', 'T') + 'Z' : null;
}

function Refuse(status, error, fields) {
  return { ok: false, status, error, fields: fields || undefined };
}

function RefuseNotFound() {
  return Refuse(404, "That job requisition doesn't exist.");
}

function RefuseNoAccess() {
  return Refuse(403, "You don't have access to do that.");
}

function RefuseChanged() {
  return Refuse(409, 'Someone has just updated this job requisition. Please reload the page and try again.');
}

function ReadNote(value, isRequired, missingMessage) {
  const note = ValidateComment(value, isRequired);
  if (note.ok) {
    return note;
  }
  const isMissing = value === undefined || value === null || (typeof value === 'string' && value.trim() === '');
  const message = isMissing && missingMessage ? missingMessage : note.error;
  return Refuse(400, message, { comment: message });
}

function HasRequestChanged(row, values) {
  return Object.keys(values).some((field) => values[field] !== row[field]);
}

const { ReadPanelSizes } = require('./PanelSizes');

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

function CreateHiringRequestService({ requestStore, templateStore, jobRoleStore, interviewerStore, hiringManagerStore, aiStore, skillQueue, logger, onWithdrawn, hrSkillEditEnabled = false }) {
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

  function CheckPanelSizes(body, values) {
    const read = ReadPanelSizes(body.panelSizes, templateStore.ListPhases(values.templateId));
    if (!read.ok) return { panelSizes: read.error };
    values.panelSizes = read.text;
    return {};
  }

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

  function CanUserSeeRequest(user, row) {
    if (CanSeeAllRequests(user.role)) {
      return true;
    }
    return CanCreateRequests(user.role) && (row.requestedBy === user.id || row.hiringManagerId === user.id);
  }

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

  function ListRequestsFor(user) {
    if (!CanOpenRequestsPage(user.role)) {
      return RefuseNoAccess();
    }
    const rows = CanSeeAllRequests(user.role) ? requestStore.ListAll() : requestStore.ListByOwnerOrHiringManager(user.id);
    return { ok: true, requests: rows.map(ToRequestSummary) };
  }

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
      skillEditingEnabled: CanReviewRequests(user.role) && hrSkillEditEnabled === true,
      allowedActions: DescribeAllowedActions(user, row),
    };
  }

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

  function ListHiringManagerChoices(user) {
    if (!CanCreateRequests(user.role)) {
      return RefuseNoAccess();
    }
    const leads = hiringManagerStore ? hiringManagerStore.ListActive() : [];
    return { ok: true, hiringManagers: leads.filter((lead) => lead.id !== user.id) };
  }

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

  function StartReview(user, id) {
    return TakeReviewStep(user, id, 'START_REVIEW', null);
  }

  function SendBack(user, id, body) {
    return TakeReviewStep(user, id, 'SEND_BACK', body);
  }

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

  function SaveSkills(user, id, body) {
    if (!CanReviewRequests(user.role)) return RefuseNoAccess();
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

  function NoticeWithdrawal(id) {
    logger.LogInfo(FormatReference(id) + ' withdrawn: no vacancy or candidates to close yet.');
  }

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
