'use strict';

const { RequestStatuses } = require('../config/RequestWorkflow');
const { CanReviewRequests } = require('../config/RequestPermissions');

const GeneralCriteria = Object.freeze([
  { name: 'Communication', descriptions: ['Struggles to communicate ideas or listen to others.', 'Communicates with support but important details may be unclear.', 'Shares information clearly in familiar situations and listens to others.', 'Communicates clearly and adapts messages to different people.', 'Communicates with exceptional clarity, empathy and active listening.'] },
  { name: 'Problem solving', descriptions: ['Cannot yet identify a workable next step, even with guidance.', 'Identifies simple next steps with close guidance.', 'Works through familiar problems using a sensible approach.', 'Breaks down unfamiliar problems and evaluates possible solutions.', 'Approaches complex problems thoughtfully and helps others find effective solutions.'] },
  { name: 'Teamwork', descriptions: ['Has difficulty contributing respectfully to shared work.', 'Contributes with regular guidance and reminders.', 'Works cooperatively and completes their part of shared tasks.', 'Actively supports teammates and handles differing views constructively.', 'Builds trust, includes others and helps the team work effectively.'] },
  { name: 'Professionalism', descriptions: ['Needs substantial support to act reliably and respectfully.', 'Shows developing reliability and responds to guidance.', 'Acts respectfully, follows agreed expectations and takes responsibility.', 'Consistently demonstrates reliability, integrity and accountability.', 'Sets an excellent example through integrity, ownership and respect.'] },
]);

// I create five criterion-specific descriptions without assuming that an intern has previous employment.
function CreateSkillDescriptions(name, seniority) {
  const subject = name.toLowerCase();
  if (seniority === 'INTERN') return [
    'No clear evidence of ' + subject + ' yet, even with a simple prompt.',
    'Shows an initial understanding of ' + subject + ' with close guidance.',
    'Shows a developing foundation in ' + subject + ' through learning, study or practical examples.',
    'Applies ' + subject + ' well in relevant tasks and learns from feedback.',
    'Shows strong potential in ' + subject + ' and can explain or demonstrate thoughtful application.',
  ];
  return [
    'No clear evidence of ' + subject + ' in the material reviewed.',
    'Limited evidence of ' + subject + '; would need substantial guidance.',
    'Sufficient evidence of ' + subject + ' for the expected level.',
    'Strong evidence of ' + subject + ' with consistent application.',
    'Exceptional evidence of ' + subject + ' and effective application in demanding situations.',
  ];
}

// I build the initial rubric from the approved must-have skills and the four general criteria.
function BuildInitialRubric(skills, seniority) {
  const skillRows = skills.map((skill) => ({ name: skill.name, category: skill.category, weight: skill.weight, assessmentScope: 'CV', scoreDescriptions: CreateSkillDescriptions(skill.name, seniority) }));
  const existingNames = new Set(skillRows.map((skill) => skill.name.toLowerCase()));
  const generalRows = GeneralCriteria.filter((criterion) => !existingNames.has(criterion.name.toLowerCase())).map((criterion) => ({ name: criterion.name, category: 'NICE_TO_HAVE', weight: 2, assessmentScope: 'INTERVIEW', scoreDescriptions: criterion.descriptions }));
  return [...skillRows, ...generalRows];
}

// I hold the rules for drafting, editing and publishing vacancies separately from HTTP routing.
function CreateVacancyService({ requestStore, vacancyStore, aiStore, queue, logger }) {
  function Refuse(status, error) { return { ok: false, status, error }; }
  function RequireHR(user) { return Boolean(user && CanReviewRequests(user.role)); }
  function FindRequest(id) { return requestStore.FindById(id); }

  // I expose only vacancies that HR has published and moved into VACANCY_OPEN.
  function ListPublicVacancies() { return { ok: true, vacancies: vacancyStore.ListPublished() }; }
  // I return the public advert and the minimum job details needed by a candidate to understand it.
  function GetPublicVacancy(id) { const vacancy = vacancyStore.ListPublished().find((item) => item.id === id); return vacancy ? { ok: true, vacancy } : Refuse(404, 'That vacancy is not available.'); }
  // I give HR the draft, rubric and current AI job state for a requisition they can review.
  function GetForHR(user, id) {
    if (!RequireHR(user)) return Refuse(403, "You don't have access to do that.");
    const request = FindRequest(id);
    if (!request) return Refuse(404, "That job requisition doesn't exist.");
    let rubric = vacancyStore.ListRubric(id);
    if (!rubric.length && request.status === RequestStatuses.REQUIREMENTS_REVIEW) { rubric = BuildInitialRubric(aiStore.ListSkills(id), request.seniority); if (rubric.length) vacancyStore.SaveRubric(id, rubric); }
    return { ok: true, advert: vacancyStore.GetAdvert(id), rubric: vacancyStore.ListRubric(id), aiJob: vacancyStore.LatestAdvertJob(id) };
  }
  // I queue advert generation only after HR has reviewed the skill list.
  function DraftAdvert(user, id) {
    if (!RequireHR(user)) return Refuse(403, "You don't have access to do that.");
    const request = FindRequest(id);
    if (!request) return Refuse(404, "That job requisition doesn't exist.");
    if (request.status !== RequestStatuses.REQUIREMENTS_REVIEW) return Refuse(409, 'An advert can only be drafted during requirements review.');
    if (!aiStore.ListSkills(id).length) return Refuse(409, 'Save the skills before drafting the advert.');
    try { const jobId = queue.Enqueue(id, user.id, 'DRAFT_ADVERT'); return { ok: true, jobId, message: 'Advert drafting has been queued.' }; }
    catch (error) { return Refuse(409, 'An AI job is already active. Please wait and try again.'); }
  }
  // I let HR edit a complete advert draft or published advert without changing the original job description.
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
  // I validate and replace the complete HR-edited rubric, keeping five descriptions for every criterion.
  function SaveRubric(user, id, body) {
    if (!RequireHR(user)) return Refuse(403, "You don't have access to do that.");
    const request = FindRequest(id);
    if (!request) return Refuse(404, "That job requisition doesn't exist.");
    if (request.status !== RequestStatuses.REQUIREMENTS_REVIEW) return Refuse(409, 'The rubric can only be edited during requirements review.');
    const rows = body && body.rubric;
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > 60) return Refuse(400, 'The rubric must contain between 1 and 60 criteria.');
    const existingRubric = vacancyStore.ListRubric(id);
    const seen = new Set(); const clean = [];
    for (const [index, row] of rows.entries()) {
      if (!row || typeof row.name !== 'string' || !row.name.trim() || row.name.trim().length > 100 || !['MUST_HAVE', 'NICE_TO_HAVE'].includes(row.category) || !Number.isInteger(row.weight) || row.weight < 1 || row.weight > 5 || !Array.isArray(row.scoreDescriptions) || row.scoreDescriptions.length !== 5 || row.scoreDescriptions.some((item) => typeof item !== 'string' || !item.trim() || item.length > 300)) return Refuse(400, 'Each rubric criterion needs a name, category, weight from 1 to 5, and five score descriptions.');
      const key = row.name.trim().toLowerCase(); if (seen.has(key)) return Refuse(400, 'Rubric criteria must have unique names.'); seen.add(key);
      const existingScope = existingRubric[index] && existingRubric[index].assessmentScope;
      clean.push({ name: row.name.trim(), category: row.category, weight: row.weight, assessmentScope: existingScope || 'CV', scoreDescriptions: row.scoreDescriptions.map((item) => item.trim()) });
    }
    vacancyStore.SaveRubric(id, clean); return { ok: true, rubric: vacancyStore.ListRubric(id) };
  }
  // I create the first rubric from the HR-approved skills and general criteria, then publish the vacancy.
  function Publish(user, id) {
    if (!RequireHR(user)) return Refuse(403, "You don't have access to do that.");
    const request = FindRequest(id);
    if (!request) return Refuse(404, "That job requisition doesn't exist.");
    if (request.status !== RequestStatuses.REQUIREMENTS_REVIEW) return Refuse(409, 'Only a requisition in requirements review can be published.');
    const advert = vacancyStore.GetAdvert(id);
    if (!advert || advert.advertText.trim().length < 100) return Refuse(409, 'Save a complete advert before publishing.');
    let rubric = vacancyStore.ListRubric(id);
    if (!rubric.length) { rubric = BuildInitialRubric(aiStore.ListSkills(id), request.seniority); if (!rubric.length) return Refuse(409, 'Add must-have skills or rubric criteria before publishing.'); vacancyStore.SaveRubric(id, rubric); }
    const changed = vacancyStore.PublishVacancy(id, user.id);
    if (!changed.ok) return Refuse(409, 'Someone has just updated this job requisition. Please reload and try again.');
    logger.LogInfo('HR published vacancy for requisition ' + id + '.');
    return { ok: true, status: RequestStatuses.VACANCY_OPEN, rubric: vacancyStore.ListRubric(id) };
  }
  return { ListPublicVacancies, GetPublicVacancy, GetForHR, DraftAdvert, SaveAdvert, SaveRubric, Publish };
}

module.exports = { CreateVacancyService, GeneralCriteria, BuildInitialRubric, CreateSkillDescriptions };
