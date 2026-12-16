'use strict';

const express = require('express');
const { RequireSignedInApi, RequireVerifiedCandidate } = require('./AccessGuards');

// I validate a managed vacancy id once for every HR-only advert action.
function ReadManagedVacancyId(req, res) {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    res.status(404).json({ error: "That job requisition doesn't exist." });
    return null;
  }
  return id;
}

// I return a service result in the same safe shape for every HR-only vacancy route.
function SendServiceResult(res, result) {
  const payload = Object.assign({}, result);
  delete payload.ok;
  return res.status(result.ok ? 200 : result.status).json(payload);
}

// I expose published vacancies publicly and keep advert, rubric and publishing actions behind HR checks.
function CreateVacancyRouter({ vacancyService, applicationService, uploadCv }) {
  const router = express.Router();
  router.get('/', (req, res) => res.json(vacancyService.ListPublicVacancies()));
  router.get('/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(404).json({ error: 'That vacancy is not available.' });
    const result = vacancyService.GetPublicVacancy(id);
    return result.ok ? res.json({ vacancy: result.vacancy }) : res.status(result.status).json({ error: result.error });
  });
  if (applicationService && uploadCv) {
    // I accept uploads only after the candidate has signed in and verified their email address.
    router.post('/:id/applications', RequireSignedInApi, RequireVerifiedCandidate, uploadCv.single('cv'), async (req, res, next) => {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id < 1) {
        if (req.file) require('node:fs/promises').unlink(req.file.path).catch(() => {});
        return res.status(404).json({ error: 'That vacancy is not available.' });
      }
      try {
        const result = await applicationService.SubmitApplication(req.currentUser, id, req.file);
        return res.status(result.ok ? 201 : result.status).json(result.ok ? { applicationId: result.applicationId, status: result.status, message: result.message } : { error: result.error });
      } catch (error) { next(error); }
    });
  }
  router.use('/manage', RequireSignedInApi);
  router.get('/manage/:id', (req, res) => {
    const id = ReadManagedVacancyId(req, res);
    if (id === null) return;
    return SendServiceResult(res, vacancyService.GetForHR(req.currentUser, id));
  });
  router.post('/manage/:id/draft', (req, res) => {
    const id = ReadManagedVacancyId(req, res);
    if (id === null) return;
    return SendServiceResult(res, vacancyService.DraftAdvert(req.currentUser, id));
  });
  router.put('/manage/:id/advert', (req, res) => {
    const id = ReadManagedVacancyId(req, res);
    if (id === null) return;
    return SendServiceResult(res, vacancyService.SaveAdvert(req.currentUser, id, req.body || {}));
  });
  router.put('/manage/:id/rubric', (req, res) => {
    const id = ReadManagedVacancyId(req, res);
    if (id === null) return;
    return SendServiceResult(res, vacancyService.SaveRubric(req.currentUser, id, req.body || {}));
  });
  router.post('/manage/:id/add-missing-criteria', (req, res) => {
    const id = ReadManagedVacancyId(req, res);
    if (id === null) return;
    return SendServiceResult(res, vacancyService.AddMissingCriteria(req.currentUser, id));
  });
  router.post('/manage/:id/rubric/:rowId/redraft', (req, res) => {
    const id = ReadManagedVacancyId(req, res);
    if (id === null) return;
    return SendServiceResult(res, vacancyService.RedraftRubricRow(req.currentUser, id, Number(req.params.rowId), req.body || {}));
  });
  router.post('/manage/:id/publish', (req, res) => {
    const id = ReadManagedVacancyId(req, res);
    if (id === null) return;
    return SendServiceResult(res, vacancyService.Publish(req.currentUser, id));
  });
  return router;
}

module.exports = { CreateVacancyRouter };
