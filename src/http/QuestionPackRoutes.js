'use strict';

const express = require('express');
const { RequireSignedInApi } = require('./AccessGuards');

function CreateQuestionPackRouter({ packService }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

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
