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
      res.status(404).json({ error: "That job requisition doesn't exist." });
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

  // Runs one service action that takes the id from the address and the JSON body, answering 200 on success.
  function RouteAction(action) {
    return (req, res) => {
      const id = ReadRequestId(req, res);
      if (id !== null) {
        SendServiceResult(res, action(req.currentUser, id, req.body || {}), 200);
      }
    };
  }

  // HR opened a submitted requisition: the page asks for it to move to In review. It is safe to repeat and
  // happens on every open, so it is not counted against the write limit (which would block simply reading).
  // It is a POST rather than a side effect of the GET, so the origin and header guard still applies.
  router.post('/:id/start-review', RouteAction(requestService.StartReview));

  // HR sends the requisition back to the Project Leader (note required).
  router.post('/:id/send-back', writeLimiter, RouteAction(requestService.SendBack));

  // HR moves the requisition on to requirements analysis (note optional).
  router.post('/:id/proceed', writeLimiter, RouteAction(requestService.ProceedToAnalysis));

  // The Project Leader withdraws their own requisition (reason required).
  router.post('/:id/withdraw', writeLimiter, RouteAction(requestService.WithdrawRequest));

  // There is deliberately no route for HR to edit the job description or to approve or decline: those
  // were removed in Phase 1, so such calls get the standard "not found" answer.

  return router;
}

module.exports = { CreateRequestRouter };
