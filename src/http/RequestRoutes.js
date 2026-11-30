'use strict';

const express = require('express');
const { ParseRequestId } = require('../util/RequestValidation');
const { CreateRateLimiter, RequireSignedInApi } = require('./Middleware');

// Sends the outcome of a service call back to the browser. A refusal becomes its status code, message and
// per-field messages; a success becomes the given status with whatever the service returned (minus the
// internal "ok" flag). One function for every route keeps the routes themselves very short.
function SendServiceResult(res, result, successStatus) {
  if (!result.ok) {
    return res.status(result.status).json({ error: result.error, fields: result.fields });
  }
  const payload = Object.assign({}, result);
  delete payload.ok;
  return res.status(successStatus).json(payload);
}

// Builds the router for the hiring request routes, all under /api/requests. The routes only translate
// between the web and the service: they read the id and body, call the service with the signed-in person,
// and send back the answer. All the rules about who may do what are in the service.
function CreateRequestRouter({ requestService, config }) {
  const router = express.Router();

  // Every route here needs someone signed in; the service then checks their role.
  router.use(RequireSignedInApi);

  // A limit on how often someone can make changes, as a guard against a runaway script or button mashing.
  const writeLimiter = CreateRateLimiter({
    windowMs: config.requestWriteWindowMs,
    limit: config.requestWriteLimit,
    skipSuccessful: false,
    message: "You're making changes very quickly. Please wait a moment and try again.",
  });

  // Reads the id from the address. Returns the number, or sends a "not found" answer and returns null.
  function ReadRequestId(req, res) {
    const id = ParseRequestId(req.params.id);
    if (id === null) {
      res.status(404).json({ error: "That request doesn't exist." });
    }
    return id;
  }

  // Lists the requests the signed-in person may see.
  router.get('/', (req, res) => {
    SendServiceResult(res, requestService.ListRequestsFor(req.currentUser), 200);
  });

  // Creates a new request (Project Leaders only).
  router.post('/', writeLimiter, (req, res) => {
    SendServiceResult(res, requestService.SubmitRequest(req.currentUser, req.body || {}), 201);
  });

  // Shows one request in full, with its history and what the person can do next.
  router.get('/:id', (req, res) => {
    const id = ReadRequestId(req, res);
    if (id !== null) {
      SendServiceResult(res, requestService.GetRequestFor(req.currentUser, id), 200);
    }
  });

  // Lets the Project Leader edit (and, if it was sent back, resubmit) their own request.
  router.patch('/:id', writeLimiter, (req, res) => {
    const id = ReadRequestId(req, res);
    if (id !== null) {
      SendServiceResult(res, requestService.EditOwnRequest(req.currentUser, id, req.body || {}), 200);
    }
  });

  // Lets HR edit the job description.
  router.patch('/:id/job-description', writeLimiter, (req, res) => {
    const id = ReadRequestId(req, res);
    if (id !== null) {
      SendServiceResult(res, requestService.EditJobDescription(req.currentUser, id, req.body || {}), 200);
    }
  });

  // Lets HR change the status (review, ask for more information, approve or decline).
  router.post('/:id/status', writeLimiter, (req, res) => {
    const id = ReadRequestId(req, res);
    if (id !== null) {
      SendServiceResult(res, requestService.ChangeRequestStatus(req.currentUser, id, req.body || {}), 200);
    }
  });

  return router;
}

module.exports = { CreateRequestRouter };
