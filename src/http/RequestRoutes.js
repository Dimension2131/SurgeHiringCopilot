'use strict';

const express = require('express');
const { ParseRequestId } = require('../util/RequestValidation');
const { CreateRateLimiter, RequireSignedInApi } = require('./AccessGuards');

// I turn a service answer into a reply. A refusal keeps its status and messages; a success drops my internal
// "ok" flag.
function SendServiceResult(res, result, successStatus) {
  if (!result.ok) {
    return res.status(result.status).json({ error: result.error, fields: result.fields });
  }
  const payload = Object.assign({}, result);
  delete payload.ok;
  return res.status(successStatus).json(payload);
}

// I set up everything under /api/requests. These routes only pass things along; the service holds the rules
// about who may do what.
function CreateRequestRouter({ requestService, config }) {
  const router = express.Router();

  // I require a signed-in person here, and the service checks their role.
  router.use(RequireSignedInApi);

  // I limit how often one person can make changes, in case of a runaway script or repeated clicking.
  const writeLimiter = CreateRateLimiter({
    windowMs: config.requestWriteWindowMs,
    limit: config.requestWriteLimit,
    skipSuccessful: false,
    message: "You're making changes very quickly. Please wait a moment and try again.",
  });

  // I read the id from the address. If it is not a valid number I answer "not found" and return null.
  function ReadRequestId(req, res) {
    const id = ParseRequestId(req.params.id);
    if (id === null) {
      res.status(404).json({ error: "That job requisition doesn't exist." });
    }
    return id;
  }

  // I list the requisitions this person may see.
  router.get('/', (req, res) => {
    SendServiceResult(res, requestService.ListRequestsFor(req.currentUser), 200);
  });

  // I create a requisition (Project Leaders only).
  router.post('/', writeLimiter, (req, res) => {
    SendServiceResult(res, requestService.SubmitRequest(req.currentUser, req.body || {}), 201);
  });

  // I list the hiring managers a Project Leader can pick on the form. This sits above "/:id" so the address
  // is never read as a requisition id.
  router.get('/hiring-managers', (req, res) => {
    SendServiceResult(res, requestService.ListHiringManagerChoices(req.currentUser), 200);
  });

  // I return one requisition with its history and the actions open to this person.
  router.get('/:id', (req, res) => {
    const id = ReadRequestId(req, res);
    if (id !== null) {
      SendServiceResult(res, requestService.GetRequestFor(req.currentUser, id), 200);
    }
  });

  // I let the Project Leader edit their own requisition, which resubmits it if HR sent it back.
  router.patch('/:id', writeLimiter, (req, res) => {
    const id = ReadRequestId(req, res);
    if (id !== null) {
      SendServiceResult(res, requestService.EditOwnRequest(req.currentUser, id, req.body || {}), 200);
    }
  });

  // I use this for actions that take an id and a JSON body.
  function RouteAction(action) {
    return (req, res) => {
      const id = ReadRequestId(req, res);
      if (id !== null) {
        SendServiceResult(res, action(req.currentUser, id, req.body || {}), 200);
      }
    };
  }

  // I move a submitted requisition to In review when HR opens it. The page calls this on every open, so I keep it
  // out of the write limit. I made it a POST so my origin and header check applies.
  router.post('/:id/start-review', RouteAction(requestService.StartReview));

  // I send it back to the Project Leader, who needs a note explaining why.
  router.post('/:id/send-back', writeLimiter, RouteAction(requestService.SendBack));

  // I move it to requirements analysis. A note is optional.
  router.post('/:id/proceed', writeLimiter, RouteAction(requestService.ProceedToAnalysis));

  // I save HR's complete skill list for this requisition.
  router.put('/:id/skills', writeLimiter, RouteAction(requestService.SaveSkills));

  // I let HR retry initial generation after the provider retries have been exhausted.
  router.post('/:id/retry-skills', writeLimiter, RouteAction(requestService.RetrySkills));

  // I ask Gemini for a fresh skill list without discarding the current list until the new one succeeds.
  router.post('/:id/regenerate-skills', writeLimiter, RouteAction(requestService.RegenerateSkills));

  // I withdraw the Project Leader's own requisition, with a reason.
  router.post('/:id/withdraw', writeLimiter, RouteAction(requestService.WithdrawRequest));

  // I have no routes for HR to approve, decline or edit the description, so those calls get "not found".

  return router;
}

module.exports = { CreateRequestRouter };
