'use strict';

const express = require('express');
const { ParseRequestId } = require('../util/RequestValidation');
const { CreateRateLimiter, RequireSignedInApi } = require('./AccessGuards');

// I send the outcome of a service call back to the browser: a refusal becomes its status code, message and
// per-field messages, and a success becomes the given status with whatever the service returned (minus the
// internal "ok" flag).
function SendServiceResult(res, result, successStatus) {
  if (!result.ok) {
    return res.status(result.status).json({ error: result.error, fields: result.fields });
  }
  const payload = Object.assign({}, result);
  delete payload.ok;
  return res.status(successStatus).json(payload);
}

// I build the router for job roles, mounted at /api/job-roles. The routes only pass things between the web
// and the service; the rules about who may see, add or hide job roles are in the service.
function CreateJobRoleRouter({ jobRoleService, config }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  // I limit how often someone can make changes, as a guard against a runaway script or button mashing.
  const writeLimiter = CreateRateLimiter({
    windowMs: config.requestWriteWindowMs,
    limit: config.requestWriteLimit,
    skipSuccessful: false,
    message: "You're making changes very quickly. Please wait a moment and try again.",
  });

  // I list the job roles that can be picked on the job requisition form.
  router.get('/', (req, res) => {
    SendServiceResult(res, jobRoleService.ListChoosableJobRoles(req.currentUser), 200);
  });

  // I list every job role, including hidden ones, for the management page.
  router.get('/manage', (req, res) => {
    SendServiceResult(res, jobRoleService.ListAllJobRoles(req.currentUser), 200);
  });

  // I add a new job role.
  router.post('/', writeLimiter, (req, res) => {
    SendServiceResult(res, jobRoleService.AddJobRole(req.currentUser, req.body || {}), 201);
  });

  // I hide or show a job role.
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
