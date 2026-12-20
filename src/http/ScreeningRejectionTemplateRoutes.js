'use strict';

const express = require('express');
const { RequireSignedInApi } = require('./AccessGuards');

function CreateScreeningRejectionTemplateRouter({ templateService }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  function SendResult(res, result) {
    if (!result.ok) return res.status(result.status).json({ error: result.error, fields: result.fields });
    const { ok, status, ...payload } = result;
    return res.status(status).json(payload);
  }

  router.get('/', (req, res) => SendResult(res, templateService.ListTemplate(req.currentUser)));
  router.put('/', (req, res) => SendResult(res, templateService.SaveTemplate(req.currentUser, req.body)));

  return router;
}

module.exports = { CreateScreeningRejectionTemplateRouter };
