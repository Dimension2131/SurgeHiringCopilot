'use strict';

const express = require('express');
const { RequireSignedInApi } = require('./AccessGuards');

// I expose the question pack: HR drafts, reads, saves, approves and deletes one per application, and an interviewer
// lists the approved packs they may read. I only check that someone is signed in; the service checks the role.
function CreateQuestionPackRouter({ packService }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  // I send a service result back as it is.
  function SendResult(res, result) {
    return res.status(result.status).json(result.ok ? result : { error: result.error, fields: result.fields });
  }

  router.get('/mine', (req, res) => SendResult(res, packService.ListPacksForInterviewer(req.currentUser)));
  router.get('/applications/:id', (req, res) => SendResult(res, packService.GetPackForHr(req.currentUser, Number(req.params.id))));
  router.post('/applications/:id/draft', (req, res) => SendResult(res, packService.DraftPack(req.currentUser, Number(req.params.id), req.body)));
  router.post('/applications/:id/save', (req, res) => SendResult(res, packService.SavePack(req.currentUser, Number(req.params.id), req.body)));
  router.post('/applications/:id/approve', (req, res) => SendResult(res, packService.ApprovePack(req.currentUser, Number(req.params.id))));
  router.post('/applications/:id/delete', (req, res) => SendResult(res, packService.DeletePack(req.currentUser, Number(req.params.id))));

  return router;
}

module.exports = { CreateQuestionPackRouter };
