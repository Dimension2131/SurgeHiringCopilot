'use strict';

const express = require('express');
const { RequireSignedInApi } = require('./AccessGuards');

function CreateInterviewScoreRouter({ scoreService }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  function SendResult(res, result) {
    return res.status(result.status).json(result.ok ? result : { error: result.error, fields: result.fields });
  }

  router.get('/mine', (req, res) => SendResult(res, scoreService.ListInterviewsToScore(req.currentUser)));
  router.get('/mine/:bookingId', (req, res) => SendResult(res, scoreService.GetScoringSheet(req.currentUser, Number(req.params.bookingId))));
  router.post('/mine/:bookingId/criteria/:criterionId', (req, res) =>
    SendResult(res, scoreService.SaveCriterionScore(req.currentUser, Number(req.params.bookingId), Number(req.params.criterionId), req.body)));
  router.get('/hr/:bookingId', (req, res) => SendResult(res, scoreService.GetScoresForHr(req.currentUser, Number(req.params.bookingId))));

  return router;
}

module.exports = { CreateInterviewScoreRouter };
