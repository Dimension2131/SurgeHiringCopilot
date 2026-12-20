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

function CreateRequestRouter({ requestService, config }) {
  const router = express.Router();

  router.use(RequireSignedInApi);

  const writeLimiter = CreateRateLimiter({
    windowMs: config.requestWriteWindowMs,
    limit: config.requestWriteLimit,
    skipSuccessful: false,
    message: "You're making changes very quickly. Please wait a moment and try again.",
  });

  function ReadRequestId(req, res) {
    const id = ParseRequestId(req.params.id);
    if (id === null) {
      res.status(404).json({ error: "That job requisition doesn't exist." });
    }
    return id;
  }

  router.get('/', (req, res) => {
    SendServiceResult(res, requestService.ListRequestsFor(req.currentUser), 200);
  });

  router.post('/', writeLimiter, (req, res) => {
    SendServiceResult(res, requestService.SubmitRequest(req.currentUser, req.body || {}), 201);
  });

  router.get('/hiring-managers', (req, res) => {
    SendServiceResult(res, requestService.ListHiringManagerChoices(req.currentUser), 200);
  });

  router.get('/:id', (req, res) => {
    const id = ReadRequestId(req, res);
    if (id !== null) {
      SendServiceResult(res, requestService.GetRequestFor(req.currentUser, id), 200);
    }
  });

  router.patch('/:id', writeLimiter, (req, res) => {
    const id = ReadRequestId(req, res);
    if (id !== null) {
      SendServiceResult(res, requestService.EditOwnRequest(req.currentUser, id, req.body || {}), 200);
    }
  });

  function RouteAction(action) {
    return (req, res) => {
      const id = ReadRequestId(req, res);
      if (id !== null) {
        SendServiceResult(res, action(req.currentUser, id, req.body || {}), 200);
      }
    };
  }

  router.post('/:id/start-review', RouteAction(requestService.StartReview));

  router.post('/:id/send-back', writeLimiter, RouteAction(requestService.SendBack));

  router.post('/:id/proceed', writeLimiter, RouteAction(requestService.ProceedToAnalysis));

  router.put('/:id/skills', writeLimiter, RouteAction(requestService.SaveSkills));

  router.post('/:id/retry-skills', writeLimiter, RouteAction(requestService.RetrySkills));

  router.post('/:id/regenerate-skills', writeLimiter, RouteAction(requestService.RegenerateSkills));

  router.post('/:id/withdraw', writeLimiter, RouteAction(requestService.WithdrawRequest));


  return router;
}

module.exports = { CreateRequestRouter };
