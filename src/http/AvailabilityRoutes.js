'use strict';

const express = require('express');
const { CanManageOwnAvailability, AvailabilityMessages } = require('../config/AvailabilityRules');
const { CreateRateLimiter, RequireSignedInApi } = require('./AccessGuards');

// I send the outcome of a service call back to the browser.
function SendServiceResult(res, result) {
  const { ok, status, ...payload } = result;
  return res.status(status).json(payload);
}

// I build the router for a person's own busy time, mounted at /api/availability.
function CreateAvailabilityRouter({ availabilityService, config }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  // I turn away every role that cannot be an interviewer before anything else happens. The service checks again.
  router.use((req, res, next) => (CanManageOwnAvailability(req.currentUser.role)
    ? next()
    : res.status(403).json({ error: AvailabilityMessages.NOT_ALLOWED })));

  // I limit how often changes can be made, as a guard against button mashing.
  const writeLimiter = CreateRateLimiter({
    windowMs: config.requestWriteWindowMs,
    limit: config.requestWriteLimit,
    skipSuccessful: false,
    message: "You're making changes very quickly. Please wait a moment and try again.",
  });

  // I list the signed-in person's upcoming busy time and the choices for a new block.
  router.get('/', (req, res) => SendServiceResult(res, availabilityService.ListMyAvailability(req.currentUser)));

  // I add a block of busy time for the signed-in person.
  router.post('/', writeLimiter, (req, res) => SendServiceResult(res, availabilityService.AddBusyBlock(req.currentUser, req.body || {})));

  // I remove one block, found by its date and start time.
  router.delete('/:busyDate/:startTime', writeLimiter, (req, res) =>
    SendServiceResult(res, availabilityService.DeleteBusyBlock(req.currentUser, req.params.busyDate, req.params.startTime)));

  return router;
}

module.exports = { CreateAvailabilityRouter };
