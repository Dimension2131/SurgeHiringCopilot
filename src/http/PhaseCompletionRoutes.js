'use strict';

const express = require('express');
const { RequireSignedInApi } = require('./AccessGuards');

function CreatePhaseCompletionRouter({ progressService }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  function SendResult(res, result) {
    return res.status(result.status).json(result.ok ? result : { error: result.error, fields: result.fields });
  }

  router.get('/', (req, res) => SendResult(res, progressService.ListPhasesToComplete(req.currentUser)));
  router.post('/', (req, res) => SendResult(res, progressService.MarkPhaseCompleted(req.currentUser, req.body)));

  return router;
}

module.exports = { CreatePhaseCompletionRouter };
