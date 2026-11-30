'use strict';

const { RoleLabels } = require('../config/Roles');
const {
  RequestStatuses, StatusLabels, ReasonLabels, SeniorityLabels, WorkArrangementLabels, InterviewerKinds,
  StatusesNeedingComment, OwnerEditableStatuses, DescriptionEditableStatuses, IsKnownChoice, ListNextStatuses,
} = require('../config/RequestWorkflow');
const { FindInterviewerLevel, PickInterviewersForCandidate } = require('../interviews/InterviewerMatching');
const {
  CanCreateRequests, CanSeeAllRequests, CanReviewRequests, CanUseRequestsPage,
} = require('../config/RequestPermissions');
const { ValidateHiringRequest, ValidateJobDescription, ValidateComment } = require('../util/RequestValidation');

// Builds the short, human-friendly code shown for a request, like REQ-0007, from its database id.
function FormatReference(id) {
  return 'REQ-' + String(id).padStart(4, '0');
}

// SQLite stores times as "2026-11-25 14:03:00" (UTC). I turn them into proper ISO times ("...T14:03:00Z")
// so the browser knows they are UTC and can show them in the visitor's own time zone.
function ToIsoTimestamp(text) {
  return text ? text.replace(' ', 'T') + 'Z' : null;
}

// Builds the standard "no" answer the routes understand: an HTTP status, a message and optional
// per-field messages. Using one shape for every refusal keeps the routes very short.
function Refuse(status, error, fields) {
  return { ok: false, status, error, fields: fields || undefined };
}

// The standard answer for a request that does not exist OR that this person is not allowed to know exists.
// I use the same answer for both, so nobody can find out which request numbers exist by trying them.
function RefuseNotFound() {
  return Refuse(404, "That request doesn't exist.");
}

// The standard answer when the role is not allowed to do something at all.
function RefuseNoAccess() {
  return Refuse(403, "You don't have access to do that.");
}

// The standard answer when two people acted at the same moment and the request is no longer how the
// caller saw it.
function RefuseChanged() {
  return Refuse(409, 'Someone has just updated this request. Please reload the page and try again.');
}

// Builds the short version of a request used in the list (no job description text), with friendly labels
// next to each code so the browser never has to translate them.
function ToRequestSummary(row) {
  return {
    id: row.id,
    reference: FormatReference(row.id),
    jobTitle: row.jobTitle,
    team: row.team,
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
    targetStartDate: row.targetStartDate,
    templateId: row.templateId,
    templateName: row.templateName,
    status: row.status,
    statusLabel: StatusLabels[row.status],
    requesterName: row.requesterName,
    createdAt: ToIsoTimestamp(row.createdAt),
    updatedAt: ToIsoTimestamp(row.updatedAt),
  };
}

// Builds one line of the history shown on the detail page, with the person's role and the status names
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

// Describes each interview phase of a request in plain words, including who runs it. HR and hiring-manager
// phases are fixed. For a phase run by "the same job role, one level up", I look up the interviewers who work
// in the request's job role and pick the level above the candidate (moving up if nobody is at that level),
// so HR can see who would be asked. A note explains when the level had to move up or nobody is set up yet.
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
    } else if (phase.interviewerKind === InterviewerKinds.HIRING_MANAGER) {
      description.runBy = 'Hiring manager';
    } else {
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

// Bundles the rules for hiring requests (who may see, create, edit and decide, and what each step does).
// The routes call this and know nothing about SQL, and the rules here know nothing about web requests,
// which keeps each part easy to explain and to change. It needs the job role, template and interviewer stores
// as well, because every request must point at a real job role and a template that fits it.
function CreateHiringRequestService({ requestStore, templateStore, jobRoleStore, interviewerStore, logger }) {
  // Checks the job role and interview template a request names. The form validation can only see that they
  // are numbers; this checks they are real and still on offer, and that the template actually fits the
  // seniority and job role chosen (a template tied to the Intern level cannot go with a Senior hire).
  // Returns an object of messages keyed by field name, empty when everything is fine.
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

  // Decides whether this person may see this request: HR, IT admins and management see all of them; a
  // Project Leader sees only the ones they wrote themselves.
  function CanUserSeeRequest(user, row) {
    if (CanSeeAllRequests(user.role)) {
      return true;
    }
    return CanCreateRequests(user.role) && row.requestedBy === user.id;
  }

  // Works out what this person can do with this request right now, so the page only offers real actions.
  // The server checks the same rules again whenever someone actually tries to do one of them.
  function DescribeAllowedActions(user, row) {
    const isOwner = CanCreateRequests(user.role) && row.requestedBy === user.id;
    const canReview = CanReviewRequests(user.role);
    return {
      canEdit: isOwner && OwnerEditableStatuses.includes(row.status),
      canEditDescription: canReview && DescriptionEditableStatuses.includes(row.status),
      nextStatuses: canReview
        ? ListNextStatuses(row.status).map((status) => ({
          value: status,
          label: StatusLabels[status],
          commentRequired: StatusesNeedingComment.includes(status),
        }))
        : [],
    };
  }

  // Lists the requests this person is allowed to see, newest activity first.
  function ListRequestsFor(user) {
    if (!CanUseRequestsPage(user.role)) {
      return RefuseNoAccess();
    }
    const rows = CanSeeAllRequests(user.role) ? requestStore.ListAll() : requestStore.ListByOwner(user.id);
    return { ok: true, requests: rows.map(ToRequestSummary) };
  }

  // Returns one request in full (descriptions, history and what this person may do next). A request the
  // person may not see is reported as "not found", exactly like one that does not exist.
  function GetRequestFor(user, id) {
    if (!CanUseRequestsPage(user.role)) {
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
      allowedActions: DescribeAllowedActions(user, row),
    };
  }

  // Creates a new hiring request for a Project Leader. It validates the form on the server, then saves it
  // with the status SUBMITTED. Nobody else can create requests.
  function SubmitRequest(user, body) {
    if (!CanCreateRequests(user.role)) {
      return RefuseNoAccess();
    }
    const checked = ValidateHiringRequest(body);
    if (!checked.ok) {
      return Refuse(400, 'Please check the details and try again.', checked.errors);
    }
    const choiceErrors = CheckJobRoleAndTemplate(checked.values);
    if (Object.keys(choiceErrors).length > 0) {
      return Refuse(400, 'Please check the details and try again.', choiceErrors);
    }
    const saved = requestStore.CreateRequest(user.id, checked.values);
    logger.LogInfo('Hiring request ' + FormatReference(saved.id) + ' submitted by "' + user.username + '"');
    return { ok: true, id: saved.id, reference: FormatReference(saved.id) };
  }

  // Lets a Project Leader change their own request while it is still SUBMITTED or has been sent back
  // (NEEDS_INFO). Editing a sent-back request resubmits it, so HR sees it again. After a decision it is locked.
  function EditOwnRequest(user, id, body) {
    if (!CanCreateRequests(user.role)) {
      return RefuseNoAccess();
    }
    const row = requestStore.FindById(id);
    if (!row || row.requestedBy !== user.id) {
      return RefuseNotFound();
    }
    if (!OwnerEditableStatuses.includes(row.status)) {
      return Refuse(409, 'This request is ' + StatusLabels[row.status].toLowerCase() + ", so it can't be edited any more.");
    }

    const checked = ValidateHiringRequest(body);
    const note = ValidateComment(body.comment, false);
    if (!checked.ok || !note.ok) {
      const errors = Object.assign({}, checked.ok ? {} : checked.errors, note.ok ? {} : { comment: note.error });
      return Refuse(400, 'Please check the details and try again.', errors);
    }

    const choiceErrors = CheckJobRoleAndTemplate(checked.values);
    if (Object.keys(choiceErrors).length > 0) {
      return Refuse(400, 'Please check the details and try again.', choiceErrors);
    }

    const resubmitting = row.status === RequestStatuses.NEEDS_INFO;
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

  // Lets HR rewrite the job description the Project Leader drafted. The Project Leader's original draft is
  // kept untouched, and the edit is recorded in the history. It is locked once a decision has been made.
  function EditJobDescription(user, id, body) {
    if (!CanReviewRequests(user.role)) {
      return RefuseNoAccess();
    }
    const row = requestStore.FindById(id);
    if (!row) {
      return RefuseNotFound();
    }
    if (!DescriptionEditableStatuses.includes(row.status)) {
      return Refuse(409, 'This request is ' + StatusLabels[row.status].toLowerCase() + ", so the job description can't be changed any more.");
    }

    const description = ValidateJobDescription(body.jobDescription);
    const note = ValidateComment(body.comment, false);
    if (!description.ok || !note.ok) {
      const errors = Object.assign({}, description.ok ? {} : { jobDescription: description.error }, note.ok ? {} : { comment: note.error });
      return Refuse(400, 'Please check the details and try again.', errors);
    }

    const result = requestStore.UpdateDescription({
      id, actorId: user.id, expectedStatus: row.status, description: description.value, comment: note.value,
    });
    if (!result.ok) {
      return RefuseChanged();
    }
    logger.LogInfo('Job description of ' + FormatReference(id) + ' edited by "' + user.username + '"');
    return { ok: true };
  }

  // Lets HR move a request along (in review, needs more information, approved or declined). It only allows
  // moves the workflow permits, and it insists on a note when HR sends a request back or declines it.
  function ChangeRequestStatus(user, id, body) {
    if (!CanReviewRequests(user.role)) {
      return RefuseNoAccess();
    }
    const row = requestStore.FindById(id);
    if (!row) {
      return RefuseNotFound();
    }
    if (!IsKnownChoice(StatusLabels, body.status)) {
      return Refuse(400, 'Please choose a status.', { status: 'Please choose a status.' });
    }
    if (!ListNextStatuses(row.status).includes(body.status)) {
      return Refuse(409, 'A request that is ' + StatusLabels[row.status].toLowerCase() + " can't be moved to " + StatusLabels[body.status].toLowerCase() + '.');
    }
    const note = ValidateComment(body.comment, StatusesNeedingComment.includes(body.status));
    if (!note.ok) {
      return Refuse(400, note.error, { comment: note.error });
    }

    const result = requestStore.ChangeStatus({
      id, actorId: user.id, expectedStatus: row.status, newStatus: body.status, comment: note.value,
    });
    if (!result.ok) {
      return RefuseChanged();
    }
    logger.LogInfo(FormatReference(id) + ' moved from ' + row.status + ' to ' + body.status + ' by "' + user.username + '"');
    return { ok: true };
  }

  return {
    ListRequestsFor,
    GetRequestFor,
    SubmitRequest,
    EditOwnRequest,
    EditJobDescription,
    ChangeRequestStatus,
  };
}

module.exports = { CreateHiringRequestService };
