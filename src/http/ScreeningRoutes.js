'use strict';

const express = require('express');
const { RequireSignedInApi } = require('./AccessGuards');
const { CanViewScreening } = require('../config/ScreeningPermissions');

function RequireScreeningAccess(req, res, next) {
  if (!req.currentUser || !CanViewScreening(req.currentUser.role)) {
    return res.status(403).json({ error: "You don't have access to screening." });
  }
  return next();
}

function ParseApplicationId(text) {
  const applicationId = Number(text);
  return Number.isSafeInteger(applicationId) && applicationId >= 1 ? applicationId : null;
}

function CreateScreeningRouter({ screeningService, managerCoverService, manualReviewService }) {
  const router = express.Router();
  router.use(RequireSignedInApi, RequireScreeningAccess);

  router.get('/vacancies', (req, res) => {
    const result = screeningService.ListOpenVacanciesForScreening();
    return res.status(200).json({ vacancies: result.vacancies });
  });

  router.get('/assessment-queue', (req, res) => {
    const result = screeningService.GetAssessmentQueueStatus();
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(200).json({ queue: result.queue });
  });

  router.get('/ai-diagnostics', (req, res) => {
    const result = screeningService.GetAiDiagnostics();
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(200).json({ diagnostics: result.diagnostics });
  });

  router.post('/assessment-queue/retry-failed', (req, res) => {
    const result = screeningService.RetryFailedAssessments();
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(200).json({ requeued: result.requeued, queue: result.queue });
  });

  router.get('/vacancies/:id/applications', (req, res) => {
    const vacancyId = Number(req.params.id);
    if (!Number.isSafeInteger(vacancyId) || vacancyId < 1) {
      return res.status(404).json({ error: 'That vacancy is not open for screening.' });
    }
    const result = screeningService.ListRankedApplicationsForVacancy(vacancyId);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    const payload = Object.assign({}, result);
    delete payload.ok;
    delete payload.status;
    return res.status(200).json(payload);
  });

  router.post('/applications/:id/shortlist', (req, res) => {
    const applicationId = ParseApplicationId(req.params.id);
    if (!applicationId) return res.status(404).json({ error: 'That application was not found.' });
    const result = screeningService.ShortlistApplication(applicationId, req.currentUser.id);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(200).json({ ok: true, alreadyShortlisted: result.alreadyShortlisted });
  });

  router.post('/applications/:id/reveal-contact', (req, res) => {
    const applicationId = ParseApplicationId(req.params.id);
    if (!applicationId) return res.status(404).json({ error: 'That application was not found.' });
    const body = req.body || {};
    const result = screeningService.RevealCandidateContact(applicationId, req.currentUser.id, body.reasonCode, body.otherReasonText);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(200).json({ contact: result.contact });
  });

  router.post('/applications/:id/test-email', async (req, res) => {
    const result = await screeningService.SendTestEmail(ParseApplicationId(req.params.id), req.currentUser.id);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(200).json({ previewUrl: result.previewUrl });
  });

  if (manualReviewService) {
    const Id = (req) => ParseApplicationId(req.params.id);
    const Send = (res, result) => {
      if (!result.ok) return res.status(result.status).json({ error: result.error });
      const payload = Object.assign({}, result);
      delete payload.ok;
      delete payload.status;
      return res.status(200).json(payload);
    };
    router.get('/applications/:id/manual-review', (req, res) => Send(res, manualReviewService.GetReview(Id(req))));
    router.post('/applications/:id/manual-review', (req, res) => Send(res, manualReviewService.SaveReview(Id(req), req.currentUser.id, req.body || {})));
    router.post('/applications/:id/cv-view', async (req, res, next) => {
      try { return Send(res, await manualReviewService.OpenCv(Id(req), req.currentUser.id, (req.body || {}).reasonCode)); } catch (error) { return next(error); }
    });
    router.get('/applications/:id/cv-page/:page', async (req, res, next) => {
      if (req.get('sec-fetch-site') === 'cross-site') return res.status(403).json({ error: 'That request was blocked.' });
      try {
        const result = await manualReviewService.GetPage(Id(req), req.currentUser.id, String(req.query.reason || ''), Number(req.params.page));
        if (!result.ok) return res.status(result.status).json({ error: result.error });
        return res.status(200).type('png').send(result.image);
      } catch (error) { return next(error); }
    });
  }

  router.get('/unavailable-managers', (req, res) => {
    res.status(200).json({ vacancies: managerCoverService ? managerCoverService.ListUnavailableHiringManagers().vacancies : [] });
  });

  router.post('/vacancies/:id/hiring-manager', (req, res) => {
    if (!managerCoverService) return res.status(404).json({ error: 'Reassignment is not available.' });
    const result = managerCoverService.ReassignHiringManager(Number(req.params.id), Number((req.body || {}).managerId), req.currentUser.id);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(200).json({ ok: true });
  });

  return router;
}

module.exports = { CreateScreeningRouter, RequireScreeningAccess };
