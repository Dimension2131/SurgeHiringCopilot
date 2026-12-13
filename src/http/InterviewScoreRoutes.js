'use strict';

const express = require('express');
const { RequireSignedInApi } = require('./AccessGuards');

// I expose interview scoring: the booked interviewer's list, scoring sheet and save, and HR's read-only view.
// I only check that someone is signed in and pass them to the service, which checks the role itself.
function CreateInterviewScoreRouter({ scoreService }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  // I send a service result back as it is.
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
