'use strict';

const express = require('express');
const { RequireSignedInApi, RequireVerifiedCandidate } = require('./AccessGuards');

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
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(404).json({ error: "That job requisition doesn't exist." });
    const result = vacancyService.GetForHR(req.currentUser, id);
    const payload = Object.assign({}, result); delete payload.ok;
    return res.status(result.ok ? 200 : result.status).json(payload);
  });
  router.post('/manage/:id/draft', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(404).json({ error: "That job requisition doesn't exist." });
    const result = vacancyService.DraftAdvert(req.currentUser, id);
    const payload = Object.assign({}, result); delete payload.ok;
    return res.status(result.ok ? 200 : result.status).json(payload);
  });
  router.put('/manage/:id/advert', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(404).json({ error: "That job requisition doesn't exist." });
    const result = vacancyService.SaveAdvert(req.currentUser, id, req.body || {});
    const payload = Object.assign({}, result); delete payload.ok;
    return res.status(result.ok ? 200 : result.status).json(payload);
  });
  router.put('/manage/:id/rubric', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(404).json({ error: "That job requisition doesn't exist." });
    const result = vacancyService.SaveRubric(req.currentUser, id, req.body || {});
    const payload = Object.assign({}, result); delete payload.ok;
    return res.status(result.ok ? 200 : result.status).json(payload);
  });
  router.post('/manage/:id/publish', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(404).json({ error: "That job requisition doesn't exist." });
    const result = vacancyService.Publish(req.currentUser, id);
    const payload = Object.assign({}, result); delete payload.ok;
    return res.status(result.ok ? 200 : result.status).json(payload);
  });
  return router;
}

module.exports = { CreateVacancyRouter };
