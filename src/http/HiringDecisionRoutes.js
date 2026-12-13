'use strict';

const express = require('express');
const { RequireSignedInApi } = require('./AccessGuards');

// I expose the hiring manager's final decision: the list of candidates waiting, the scores for one of them, and
// the one-time decision and its withdrawal while the outcome is unsent. I only check that someone is signed in and pass them to the service, which checks the
// role and the assignment itself.
function CreateHiringDecisionRouter({ decisionService }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  // I send a service result back as it is.
  function SendResult(res, result) {
    return res.status(result.status).json(result.ok ? result : { error: result.error, fields: result.fields });
  }

  router.get('/', (req, res) => SendResult(res, decisionService.ListApplicationsToDecide(req.currentUser)));
  router.get('/:applicationId', (req, res) => SendResult(res, decisionService.GetDecisionSheet(req.currentUser, Number(req.params.applicationId))));
  router.post('/:applicationId', (req, res) =>
    SendResult(res, decisionService.RecordFinalDecision(req.currentUser, Number(req.params.applicationId), req.body)));

  // I let the assigned manager withdraw a decision HR has not sent yet.
  router.post('/:applicationId/withdraw', (req, res) =>
    SendResult(res, decisionService.WithdrawFinalDecision(req.currentUser, Number(req.params.applicationId))));

  return router;
}

module.exports = { CreateHiringDecisionRouter };
