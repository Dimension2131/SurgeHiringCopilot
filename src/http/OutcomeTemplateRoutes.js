'use strict';

const express = require('express');
const { RequireSignedInApi } = require('./AccessGuards');

function CreateOutcomeTemplateRouter({ templateService }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  function SendResult(res, result) {
    if (!result.ok) return res.status(result.status).json({ error: result.error, fields: result.fields });
    const { ok, status, ...payload } = result;
    return res.status(status).json(payload);
  }

  router.get('/', (req, res) => SendResult(res, templateService.ListTemplates(req.currentUser)));
  router.post('/', (req, res) => SendResult(res, templateService.CreateTemplate(req.currentUser, req.body)));
  router.put('/:id', (req, res) => SendResult(res, templateService.UpdateTemplate(req.currentUser, Number(req.params.id), req.body)));
  router.delete('/:id', (req, res) => SendResult(res, templateService.DeleteTemplate(req.currentUser, Number(req.params.id))));

  return router;
}

module.exports = { CreateOutcomeTemplateRouter };
