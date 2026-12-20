'use strict';

const { RequestStatuses } = require('../config/RequestWorkflow');
const { CanReviewRequests } = require('../config/RequestPermissions');
const { CriteriaSetCodes, CriteriaSets } = require('../config/InterviewCriteriaSets');
const { RubricScopes } = require('../config/InterviewScoringRules');
const { FixedCriterionWeight, CriterionDescriptions, CreateSkillDescriptions, DescriptionOrigins, ProtectedOrigins, DraftStatuses } = require('../config/RubricDescriptions');

function ListTemplateCriteria(phases) {
  const selections = phases.flatMap((phase) => phase.criteriaSets);
  return Object.keys(CriteriaSets).filter((code) => code !== CriteriaSetCodes.SKILLS).flatMap((code) => {
    const forThisSet = selections.filter((selection) => selection.code === code);
    const usesWholeSet = forThisSet.some((selection) => selection.criterionNames.length === 0);
    const namedCriteria = new Set(forThisSet.flatMap((selection) => selection.criterionNames));
    return CriteriaSets[code].criterionNames.filter((name) => usesWholeSet || namedCriteria.has(name)).map((name) => ({ name, criteriaSet: code }));
  });
}

function BuildCriterionRows(phases, takenNames, onStage = null) {
  const lowerTakenNames = new Set(takenNames.map((name) => name.toLowerCase()));
  const criteria = ListTemplateCriteria(phases).filter((criterion) => !lowerTakenNames.has(criterion.name.toLowerCase()));
  if (onStage) onStage('WEIGHT_ASSIGNMENT');
  return criteria.map((criterion) => ({
    name: criterion.name, category: 'NICE_TO_HAVE', weight: FixedCriterionWeight, assessmentScope: RubricScopes.INTERVIEW,
    criteriaSet: criterion.criteriaSet, scoreDescriptions: CriterionDescriptions[criterion.name].slice(),
  }));
}

function BuildInitialRubric(skills, seniority, phases, onStage = null) {
  const skillRows = skills.map((skill) => ({ name: skill.name, category: skill.category, weight: skill.weight, assessmentScope: RubricScopes.CV, criteriaSet: CriteriaSetCodes.SKILLS, scoreDescriptions: CreateSkillDescriptions(skill.name, seniority) }));
  if (onStage) onStage('CRITERION_GENERATION');
  return [...skillRows, ...BuildCriterionRows(phases, skillRows.map((row) => row.name), onStage)];
}

function CreateVacancyService({ requestStore, vacancyStore, aiStore, templateStore, queue, logger, operationProgressService }) {
  function Refuse(status, error) { return { ok: false, status, error }; }
  function RequireHR(user) { return Boolean(user && CanReviewRequests(user.role)); }
  function FindRequest(id) { return requestStore.FindById(id); }

  function BuildRubricForRequest(request, onStage = null) {
    const skills = aiStore.ListSkills(request.id);
    const phases = templateStore.ListPhases(request.templateId);
    return BuildInitialRubric(skills, request.seniority, phases, onStage);
  }
  function BeginRubricProgress(user, requestId, stageKey = 'REQUIREMENT_ANALYSIS') {
    if (!operationProgressService) return null;
    try {
      const id = operationProgressService.Create({ operationType: 'RUBRIC', subjectType: 'HIRING_REQUEST', subjectId: requestId, ownerId: user && user.id });
      return { id, started: operationProgressService.Start(id, { stageKey }) };
    } catch (error) {
      if (logger && typeof logger.LogWarn === 'function') logger.LogWarn('Rubric progress could not be initialized: ' + error.name);
      return null;
    }
  }
  function UpdateRubricProgress(progress, method, ...args) {
    if (!progress || !progress.started || !operationProgressService || typeof operationProgressService[method] !== 'function') return false;
    try { return operationProgressService[method](progress.id, ...args); }
    catch (error) {
      if (logger && typeof logger.LogWarn === 'function') logger.LogWarn('Rubric progress update could not be recorded: ' + error.name);
      return false;
    }
  }
  function EnterRubricStage(progress, stageKey) { UpdateRubricProgress(progress, 'EnterStage', stageKey); }
  function FinishRubricBuild(progress) { UpdateRubricProgress(progress, 'Complete'); }
  function FailRubricBuild(progress) { UpdateRubricProgress(progress, 'Fail', 'INVALID_RUBRIC'); }
  function HandOffRubricDrafts(progress, requestId) {
    if (!progress || !progress.started) return;
    const pending = vacancyStore.ListRubric(requestId).some((row) => row.draftStatus === DraftStatuses.QUEUED || row.draftStatus === DraftStatuses.RUNNING);
    if (pending) UpdateRubricProgress(progress, 'HandOff');
    else FinishRubricBuild(progress);
  }
  function FindMissingRows(request, rubric) {
    return BuildCriterionRows(templateStore.ListPhases(request.templateId), rubric.map((row) => row.name));
  }
  function HasMissingCriteria(request, rubric) {
    return request.status === RequestStatuses.REQUIREMENTS_REVIEW && rubric.length > 0 && FindMissingRows(request, rubric).length > 0;
  }
  function ListPublicVacancies() { return { ok: true, vacancies: vacancyStore.ListPublished() }; }
  function GetPublicVacancy(id) { const vacancy = vacancyStore.ListPublished().find((item) => item.id === id); return vacancy ? { ok: true, vacancy } : Refuse(404, 'That vacancy is not available.'); }
  function GetForHR(user, id) {
    if (!RequireHR(user)) return Refuse(403, "You don't have access to do that.");
    const request = FindRequest(id);
    if (!request) return Refuse(404, "That job requisition doesn't exist.");
    let rubric = vacancyStore.ListRubric(id);
    if (!rubric.length && request.status === RequestStatuses.REQUIREMENTS_REVIEW) {
      const progress = BeginRubricProgress(user, id);
      try {
        rubric = BuildRubricForRequest(request, (stageKey) => EnterRubricStage(progress, stageKey));
        EnterRubricStage(progress, 'VALIDATION');
        if (rubric.some((row) => !row.name || !Number.isInteger(row.weight) || row.weight < 1 || row.weight > 5)) throw new Error('The initial rubric contains an invalid criterion.');
        if (rubric.length) {
          EnterRubricStage(progress, 'SAVING');
          vacancyStore.SaveRubric(id, rubric);
          vacancyStore.QueueStaticRubricDrafts(id);
          HandOffRubricDrafts(progress, id);
          queue.Wake();
        } else FinishRubricBuild(progress);
      } catch (error) {
        FailRubricBuild(progress);
        throw error;
      }
    }
    rubric = vacancyStore.ListRubric(id);
    return { ok: true, advert: vacancyStore.GetAdvert(id), rubric, hasMissingCriteria: HasMissingCriteria(request, rubric), aiJob: vacancyStore.LatestAdvertJob(id) };
  }
  function DraftAdvert(user, id) {
    if (!RequireHR(user)) return Refuse(403, "You don't have access to do that.");
    const request = FindRequest(id);
    if (!request) return Refuse(404, "That job requisition doesn't exist.");
    if (request.status !== RequestStatuses.REQUIREMENTS_REVIEW) return Refuse(409, 'An advert can only be drafted during requirements review.');
    if (!aiStore.ListSkills(id).length) return Refuse(409, 'Save the skills before drafting the advert.');
    try { const jobId = queue.Enqueue(id, user.id, 'DRAFT_ADVERT'); return { ok: true, jobId, message: 'Advert drafting has been queued.' }; }
    catch (error) { return Refuse(409, 'An AI job is already active. Please wait and try again.'); }
  }
  function SaveAdvert(user, id, body) {
    if (!RequireHR(user)) return Refuse(403, "You don't have access to do that.");
    const request = FindRequest(id);
    if (!request) return Refuse(404, "That job requisition doesn't exist.");
    if (![RequestStatuses.REQUIREMENTS_REVIEW, RequestStatuses.VACANCY_OPEN].includes(request.status)) return Refuse(409, 'The advert cannot be edited at this stage.');
    const text = body && body.advertText;
    if (typeof text !== 'string' || text.trim().length < 100 || text.trim().length > 12000) return Refuse(400, 'The advert must contain between 100 and 12,000 characters.');
    const advert = vacancyStore.GetAdvert(id);
    if (advert && advert.status === 'PUBLISHED') { vacancyStore.EditAdvert(text.trim(), id); return { ok: true, advert: vacancyStore.GetAdvert(id) }; }
    return { ok: true, advert: vacancyStore.SaveDraft(id, text.trim()) };
  }
  function SaveRubric(user, id, body) {
    if (!RequireHR(user)) return Refuse(403, "You don't have access to do that.");
    const request = FindRequest(id);
    if (!request) return Refuse(404, "That job requisition doesn't exist.");
    if (request.status !== RequestStatuses.REQUIREMENTS_REVIEW) return Refuse(409, 'The rubric can only be edited during requirements review.');
    const rows = body && body.rubric;
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > 60) return Refuse(400, 'The rubric must contain between 1 and 60 criteria.');
    const existingRubric = vacancyStore.ListRubric(id);
    const seen = new Set(); const clean = [];
    for (const row of rows) {
      if (!row || typeof row.name !== 'string' || !row.name.trim() || row.name.trim().length > 100 || !['MUST_HAVE', 'NICE_TO_HAVE'].includes(row.category) || !Number.isInteger(row.weight) || row.weight < 1 || row.weight > 5 || !Array.isArray(row.scoreDescriptions) || row.scoreDescriptions.length !== 5 || row.scoreDescriptions.some((item) => typeof item !== 'string' || !item.trim() || item.length > 300)) return Refuse(400, 'Each rubric criterion needs a name, category, weight from 1 to 5, and five score descriptions.');
      const key = row.name.trim().toLowerCase(); if (seen.has(key)) return Refuse(400, 'Rubric criteria must have unique names.'); seen.add(key);
      const existing = existingRubric.find((item) => item.id === row.id) || existingRubric.find((item) => item.name.toLowerCase() === key);
      const sentDescriptions = row.scoreDescriptions.map((item) => item.trim());
      const scoreDescriptions = existing && row.keepStoredDescriptions === true ? existing.scoreDescriptions : sentDescriptions;
      const isEdited = !existing || JSON.stringify(scoreDescriptions) !== JSON.stringify(existing.scoreDescriptions);
      const isStaleDraft = Boolean(existing) && existing.draftStatus === DraftStatuses.RUNNING && (existing.name !== row.name.trim() || existing.category !== row.category);
      let draftStatus = DraftStatuses.NONE;
      if (!isEdited) draftStatus = isStaleDraft ? DraftStatuses.QUEUED : existing.draftStatus;
      clean.push({ id: existing && existing.id, name: row.name.trim(), category: row.category, weight: row.weight, assessmentScope: existing ? existing.assessmentScope : RubricScopes.CV, criteriaSet: existing ? existing.criteriaSet : CriteriaSetCodes.SKILLS, scoreDescriptions,
        descriptionOrigin: isEdited ? DescriptionOrigins.HR_EDITED : existing.descriptionOrigin, draftStatus, draftAttempts: existing ? existing.draftAttempts : 0 });
    }
    vacancyStore.SaveRubric(id, clean);
    queue.Wake();
    const rubric = vacancyStore.ListRubric(id);
    return { ok: true, rubric, hasMissingCriteria: HasMissingCriteria(request, rubric) };
  }
  function AddMissingCriteria(user, id) {
    if (!RequireHR(user)) return Refuse(403, "You don't have access to do that.");
    const request = FindRequest(id);
    if (!request) return Refuse(404, "That job requisition doesn't exist.");
    if (request.status !== RequestStatuses.REQUIREMENTS_REVIEW) return Refuse(409, 'Criteria can only be added during requirements review.');
    const existingRubric = vacancyStore.ListRubric(id);
    if (!existingRubric.length) return Refuse(409, 'This requisition has no rubric yet.');
    const progress = BeginRubricProgress(user, id);
    try {
      EnterRubricStage(progress, 'CRITERION_GENERATION');
      const missingRows = BuildCriterionRows(templateStore.ListPhases(request.templateId), existingRubric.map((row) => row.name), (stageKey) => EnterRubricStage(progress, stageKey));
      EnterRubricStage(progress, 'VALIDATION');
      if (missingRows.some((row) => !row.name || !Number.isInteger(row.weight) || row.weight < 1 || row.weight > 5)) throw new Error('The additional rubric criteria are invalid.');
      EnterRubricStage(progress, 'SAVING');
      vacancyStore.AppendRubricRows(id, missingRows);
      const addedNames = new Set(missingRows.map((row) => row.name));
      vacancyStore.ListRubric(id).filter((row) => addedNames.has(row.name)).forEach((row) => vacancyStore.QueueRubricRowDraft(id, row.id));
      HandOffRubricDrafts(progress, id);
      queue.Wake();
      return { ok: true, addedRows: vacancyStore.ListRubric(id).filter((row) => addedNames.has(row.name)) };
    } catch (error) {
      FailRubricBuild(progress);
      throw error;
    }
  }
  function RedraftRubricRow(user, id, rowId, body) {
    if (!RequireHR(user)) return Refuse(403, "You don't have access to do that.");
    const request = FindRequest(id);
    if (!request) return Refuse(404, "That job requisition doesn't exist.");
    if (request.status !== RequestStatuses.REQUIREMENTS_REVIEW) return Refuse(409, 'Descriptions can only be redrafted during requirements review.');
    const row = vacancyStore.ListRubric(id).find((item) => item.id === rowId);
    if (!row) return Refuse(404, 'That rubric row no longer exists. Please reload.');
    if ([DraftStatuses.QUEUED, DraftStatuses.RUNNING].includes(row.draftStatus)) return Refuse(409, 'A draft for this row is already waiting.');
    if (ProtectedOrigins.includes(row.descriptionOrigin) && !(body && body.confirmOverwrite === true)) return Refuse(409, 'Confirm that the edited descriptions should be replaced.');
    const progress = BeginRubricProgress(user, id, 'AI_DESCRIPTIONS');
    vacancyStore.QueueRubricRowDraft(id, rowId);
    if (progress && progress.started) UpdateRubricProgress(progress, 'HandOff');
    queue.Wake();
    return { ok: true };
  }
  function Publish(user, id) {
    if (!RequireHR(user)) return Refuse(403, "You don't have access to do that.");
    const request = FindRequest(id);
    if (!request) return Refuse(404, "That job requisition doesn't exist.");
    if (request.status !== RequestStatuses.REQUIREMENTS_REVIEW) return Refuse(409, 'Only a requisition in requirements review can be published.');
    const advert = vacancyStore.GetAdvert(id);
    if (!advert || advert.advertText.trim().length < 100) return Refuse(409, 'Save a complete advert before publishing.');
    let rubric = vacancyStore.ListRubric(id);
    if (!rubric.length) {
      const progress = BeginRubricProgress(user, id);
      try {
        rubric = BuildRubricForRequest(request, (stageKey) => EnterRubricStage(progress, stageKey));
        if (!rubric.length) { FinishRubricBuild(progress); return Refuse(409, 'Add must-have skills or rubric criteria before publishing.'); }
        EnterRubricStage(progress, 'VALIDATION');
        if (rubric.some((row) => !row.name || !Number.isInteger(row.weight) || row.weight < 1 || row.weight > 5)) throw new Error('The initial rubric contains an invalid criterion.');
        EnterRubricStage(progress, 'SAVING');
        vacancyStore.SaveRubric(id, rubric);
        FinishRubricBuild(progress);
      } catch (error) {
        FailRubricBuild(progress);
        throw error;
      }
    }
    const changed = vacancyStore.PublishVacancy(id, user.id);
    if (!changed.ok) return Refuse(409, 'Someone has just updated this job requisition. Please reload and try again.');
    logger.LogInfo('HR published vacancy for requisition ' + id + '.');
    return { ok: true, status: RequestStatuses.VACANCY_OPEN, rubric: vacancyStore.ListRubric(id) };
  }
  return { ListPublicVacancies, GetPublicVacancy, GetForHR, DraftAdvert, SaveAdvert, SaveRubric, AddMissingCriteria, RedraftRubricRow, Publish };
}

module.exports = { CreateVacancyService, BuildInitialRubric };
