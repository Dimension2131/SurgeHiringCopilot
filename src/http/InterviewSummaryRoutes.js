'use strict';

const express = require('express');
const { RequireSignedInApi } = require('./AccessGuards');

function CreateInterviewSummaryRouter({ summaryService }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  function SendResult(res, result) {
    return res.status(result.status).json(result.ok ? result : { error: result.error, fields: result.fields });
  }

  router.get('/applications/:id', (req, res) => SendResult(res, summaryService.DescribeSummariesForHr(req.currentUser, Number(req.params.id))));

  router.post('/draft', (req, res) => {
    const body = req.body || {};
    return SendResult(res, summaryService.QueueSummary(req.currentUser, body.applicationId, body.phasePosition, { replaceExisting: body.replaceExisting }));
  });

  return router;
}

module.exports = { CreateInterviewSummaryRouter };
