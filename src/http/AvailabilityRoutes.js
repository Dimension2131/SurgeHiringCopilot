'use strict';

const express = require('express');
const { CanManageOwnAvailability, AvailabilityMessages } = require('../config/AvailabilityRules');
const { CreateRateLimiter, RequireSignedInApi } = require('./AccessGuards');

function SendServiceResult(res, result) {
  const { ok, status, ...payload } = result;
  return res.status(status).json(payload);
}

function CreateAvailabilityRouter({ availabilityService, config }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  router.use((req, res, next) => (CanManageOwnAvailability(req.currentUser.role)
    ? next()
    : res.status(403).json({ error: AvailabilityMessages.NOT_ALLOWED })));

  const writeLimiter = CreateRateLimiter({
    windowMs: config.requestWriteWindowMs,
    limit: config.requestWriteLimit,
    skipSuccessful: false,
    message: "You're making changes very quickly. Please wait a moment and try again.",
  });

  router.get('/', (req, res) => SendServiceResult(res, availabilityService.ListMyAvailability(req.currentUser)));

  router.post('/', writeLimiter, (req, res) => SendServiceResult(res, availabilityService.AddBusyBlock(req.currentUser, req.body || {})));

  router.delete('/:busyDate/:startTime', writeLimiter, (req, res) =>
    SendServiceResult(res, availabilityService.DeleteBusyBlock(req.currentUser, req.params.busyDate, req.params.startTime)));

  return router;
}

module.exports = { CreateAvailabilityRouter };
