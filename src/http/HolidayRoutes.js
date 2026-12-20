'use strict';

const express = require('express');
const { ParseRequestId } = require('../util/RequestValidation');
const { CanManageHolidays } = require('../config/HolidayRules');
const { CreateRateLimiter, RequireSignedInApi } = require('./AccessGuards');

function SendServiceResult(res, result, successStatus) {
  if (!result.ok) {
    return res.status(result.status).json({ error: result.error, fields: result.fields });
  }
  const payload = Object.assign({}, result);
  delete payload.ok;
  return res.status(successStatus).json(payload);
}

function CreateHolidayRouter({ holidayService, config }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  router.use((req, res, next) => (CanManageHolidays(req.currentUser.role)
    ? next()
    : res.status(403).json({ error: "You don't have access to holidays." })));

  const writeLimiter = CreateRateLimiter({
    windowMs: config.requestWriteWindowMs,
    limit: config.requestWriteLimit,
    skipSuccessful: false,
    message: "You're making changes very quickly. Please wait a moment and try again.",
  });

  router.get('/', (req, res) => SendServiceResult(res, holidayService.ListHolidaysForAdmin(req.currentUser), 200));

  router.post('/', writeLimiter, (req, res) => SendServiceResult(res, holidayService.SaveHoliday(req.currentUser, null, req.body || {}), 201));

  router.post('/blocking-types', writeLimiter, (req, res) => SendServiceResult(res, holidayService.ChangeBlockingTypes(req.currentUser, req.body || {}), 200));

  router.patch('/:id', writeLimiter, (req, res) => {
    const holidayId = ParseRequestId(req.params.id);
    if (holidayId === null) return res.status(404).json({ error: "That holiday doesn't exist." });
    return SendServiceResult(res, holidayService.SaveHoliday(req.currentUser, holidayId, req.body || {}), 200);
  });

  router.delete('/:id', writeLimiter, (req, res) => {
    const holidayId = ParseRequestId(req.params.id);
    if (holidayId === null) return res.status(404).json({ error: "That holiday doesn't exist." });
    return SendServiceResult(res, holidayService.DeleteHoliday(req.currentUser, holidayId), 200);
  });

  return router;
}

module.exports = { CreateHolidayRouter };
