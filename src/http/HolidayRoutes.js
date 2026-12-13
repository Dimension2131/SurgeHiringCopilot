'use strict';

const express = require('express');
const { ParseRequestId } = require('../util/RequestValidation');
const { CanManageHolidays } = require('../config/HolidayRules');
const { CreateRateLimiter, RequireSignedInApi } = require('./AccessGuards');

// I send the outcome of a service call back to the browser.
function SendServiceResult(res, result, successStatus) {
  if (!result.ok) {
    return res.status(result.status).json({ error: result.error, fields: result.fields });
  }
  const payload = Object.assign({}, result);
  delete payload.ok;
  return res.status(successStatus).json(payload);
}

// I build the router for holidays, mounted at /api/holidays.
function CreateHolidayRouter({ holidayService, config }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  // I turn away everyone but the IT admin before anything else happens. The service checks again.
  router.use((req, res, next) => (CanManageHolidays(req.currentUser.role)
    ? next()
    : res.status(403).json({ error: "You don't have access to holidays." })));

  // I limit how often changes can be made, as a guard against button mashing.
  const writeLimiter = CreateRateLimiter({
    windowMs: config.requestWriteWindowMs,
    limit: config.requestWriteLimit,
    skipSuccessful: false,
    message: "You're making changes very quickly. Please wait a moment and try again.",
  });

  // I list the holidays and the current blocking kinds.
  router.get('/', (req, res) => SendServiceResult(res, holidayService.ListHolidaysForAdmin(req.currentUser), 200));

  // I add a holiday.
  router.post('/', writeLimiter, (req, res) => SendServiceResult(res, holidayService.SaveHoliday(req.currentUser, null, req.body || {}), 201));

  // I save which kinds of holiday block interviews.
  router.post('/blocking-types', writeLimiter, (req, res) => SendServiceResult(res, holidayService.ChangeBlockingTypes(req.currentUser, req.body || {}), 200));

  // I change one holiday.
  router.patch('/:id', writeLimiter, (req, res) => {
    const holidayId = ParseRequestId(req.params.id);
    if (holidayId === null) return res.status(404).json({ error: "That holiday doesn't exist." });
    return SendServiceResult(res, holidayService.SaveHoliday(req.currentUser, holidayId, req.body || {}), 200);
  });

  // I delete one holiday.
  router.delete('/:id', writeLimiter, (req, res) => {
    const holidayId = ParseRequestId(req.params.id);
    if (holidayId === null) return res.status(404).json({ error: "That holiday doesn't exist." });
    return SendServiceResult(res, holidayService.DeleteHoliday(req.currentUser, holidayId), 200);
  });

  return router;
}

module.exports = { CreateHolidayRouter };
