'use strict';

const express = require('express');
const { RequireSignedInApi } = require('./AccessGuards');

function CreateHiringDecisionRouter({ decisionService }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  function SendResult(res, result) {
    return res.status(result.status).json(result.ok ? result : { error: result.error, fields: result.fields });
  }

  router.get('/', (req, res) => SendResult(res, decisionService.ListApplicationsToDecide(req.currentUser)));
  router.get('/:applicationId', (req, res) => SendResult(res, decisionService.GetDecisionSheet(req.currentUser, Number(req.params.applicationId))));
  router.post('/:applicationId', (req, res) =>
    SendResult(res, decisionService.RecordFinalDecision(req.currentUser, Number(req.params.applicationId), req.body)));

  router.post('/:applicationId/withdraw', (req, res) =>
    SendResult(res, decisionService.WithdrawFinalDecision(req.currentUser, Number(req.params.applicationId))));

  return router;
}

module.exports = { CreateHiringDecisionRouter };
