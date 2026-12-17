'use strict';

const express = require('express');
const { RequireSignedInApi } = require('./AccessGuards');
const { CanViewScreening } = require('../config/ScreeningPermissions');

// I turn away everyone except HR recruiters before any screening route runs, so a refused role never reaches the service.
function RequireScreeningAccess(req, res, next) {
  if (!req.currentUser || !CanViewScreening(req.currentUser.role)) {
    return res.status(403).json({ error: "You don't have access to screening." });
  }
  return next();
}

// I parse an application id from the URL, or return null when it is not a positive whole number.
function ParseApplicationId(text) {
  const applicationId = Number(text);
  return Number.isSafeInteger(applicationId) && applicationId >= 1 ? applicationId : null;
}

// I expose the screening list and its two HR actions: shortlist, and reveal contact details with a reason.
function CreateScreeningRouter({ screeningService, managerCoverService }) {
  const router = express.Router();
  router.use(RequireSignedInApi, RequireScreeningAccess);

  // I list the open vacancies HR can pick from.
  router.get('/vacancies', (req, res) => {
    const result = screeningService.ListOpenVacanciesForScreening();
    return res.status(200).json({ vacancies: result.vacancies });
  });

  // I return aggregate queue counts so HR can see whether failed assessments can be retried.
  router.get('/assessment-queue', (req, res) => {
    const result = screeningService.GetAssessmentQueueStatus();
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(200).json({ queue: result.queue });
  });

  // I return AI health (worker state, jobs waiting for retry, model counters) to HR recruiters only.
  router.get('/ai-diagnostics', (req, res) => {
    const result = screeningService.GetAiDiagnostics();
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(200).json({ diagnostics: result.diagnostics });
  });

  // I requeue only eligible failed assessments and wake the persistent worker immediately.
  router.post('/assessment-queue/retry-failed', (req, res) => {
    const result = screeningService.RetryFailedAssessments();
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(200).json({ requeued: result.requeued, queue: result.queue });
  });

  // I return one vacancy's ranked, anonymised applications.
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

  // I shortlist one application. Repeating the request is harmless.
  router.post('/applications/:id/shortlist', (req, res) => {
    const applicationId = ParseApplicationId(req.params.id);
    if (!applicationId) return res.status(404).json({ error: 'That application was not found.' });
    const result = screeningService.ShortlistApplication(applicationId, req.currentUser.id);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(200).json({ ok: true, alreadyShortlisted: result.alreadyShortlisted });
  });

  // I reveal a shortlisted candidate's name and email once the HR user has picked a reason from the fixed list.
  router.post('/applications/:id/reveal-contact', (req, res) => {
    const applicationId = ParseApplicationId(req.params.id);
    if (!applicationId) return res.status(404).json({ error: 'That application was not found.' });
    const body = req.body || {};
    const result = screeningService.RevealCandidateContact(applicationId, req.currentUser.id, body.reasonCode, body.otherReasonText);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(200).json({ contact: result.contact });
  });

  // I send the Ethereal-only test email.
  router.post('/applications/:id/test-email', async (req, res) => {
    const result = await screeningService.SendTestEmail(ParseApplicationId(req.params.id), req.currentUser.id);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(200).json({ previewUrl: result.previewUrl });
  });

  // I list the open vacancies that have nobody able to approve rejections.
  router.get('/unavailable-managers', (req, res) => {
    res.status(200).json({ vacancies: managerCoverService ? managerCoverService.ListUnavailableHiringManagers().vacancies : [] });
  });

  // I let HR name a replacement for one of those vacancies.
  router.post('/vacancies/:id/hiring-manager', (req, res) => {
    if (!managerCoverService) return res.status(404).json({ error: 'Reassignment is not available.' });
    const result = managerCoverService.ReassignHiringManager(Number(req.params.id), Number((req.body || {}).managerId), req.currentUser.id);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    return res.status(200).json({ ok: true });
  });

  return router;
}

module.exports = { CreateScreeningRouter, RequireScreeningAccess };
