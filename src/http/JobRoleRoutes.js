'use strict';

const express = require('express');
const { ParseRequestId } = require('../util/RequestValidation');
const { CreateRateLimiter, RequireSignedInApi } = require('./AccessGuards');

function SendServiceResult(res, result, successStatus) {
  if (!result.ok) {
    return res.status(result.status).json({ error: result.error, fields: result.fields });
  }
  const payload = Object.assign({}, result);
  delete payload.ok;
  return res.status(successStatus).json(payload);
}

function CreateJobRoleRouter({ jobRoleService, config }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  const writeLimiter = CreateRateLimiter({
    windowMs: config.requestWriteWindowMs,
    limit: config.requestWriteLimit,
    skipSuccessful: false,
    message: "You're making changes very quickly. Please wait a moment and try again.",
  });

  router.get('/', (req, res) => {
    SendServiceResult(res, jobRoleService.ListChoosableJobRoles(req.currentUser), 200);
  });

  router.get('/manage', (req, res) => {
    SendServiceResult(res, jobRoleService.ListAllJobRoles(req.currentUser), 200);
  });

  router.post('/', writeLimiter, (req, res) => {
    SendServiceResult(res, jobRoleService.AddJobRole(req.currentUser, req.body || {}), 201);
  });

  router.post('/:id/active', writeLimiter, (req, res) => {
    const id = ParseRequestId(req.params.id);
    if (id === null) {
      return res.status(404).json({ error: "That job role doesn't exist." });
    }
    return SendServiceResult(res, jobRoleService.SetJobRoleActive(req.currentUser, id, req.body || {}), 200);
  });

  return router;
}

module.exports = { CreateJobRoleRouter };
