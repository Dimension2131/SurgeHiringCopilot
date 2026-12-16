'use strict';

const express = require('express');
const { RequireSignedInApi } = require('./AccessGuards');

// I expose the AI interview summary to HR: one call lists the scored phases of an application with their summaries and
// scores, and one call asks for a summary of one phase. I only check that someone is signed in; the service checks the role.
function CreateInterviewSummaryRouter({ summaryService }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  // I send a service result back as it is.
  function SendResult(res, result) {
    return res.status(result.status).json(result.ok ? result : { error: result.error, fields: result.fields });
  }

  router.get('/applications/:id', (req, res) => SendResult(res, summaryService.DescribeSummariesForHr(req.currentUser, Number(req.params.id))));

  // I pass the application and the phase from the body as sent; the service refuses anything that is not a whole number.
  router.post('/draft', (req, res) => {
    const body = req.body || {};
    return SendResult(res, summaryService.QueueSummary(req.currentUser, body.applicationId, body.phasePosition, { replaceExisting: body.replaceExisting }));
  });

  return router;
}

module.exports = { CreateInterviewSummaryRouter };
