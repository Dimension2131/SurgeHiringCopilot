'use strict';

const express = require('express');
const { RequireSignedInApi } = require('./AccessGuards');
const { CanViewScreening } = require('../config/ScreeningPermissions');
const { CanDecideRejections } = require('../applications/RejectionService');

function CreateRejectionRouter({ rejectionService }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  function RequireRole(isAllowed) {
    return (req, res, next) => (isAllowed(req.currentUser.role) ? next() : res.status(403).json({ error: "You don't have access to that." }));
  }

  function SendResult(res, result) {
    return res.status(result.status).json(result.ok ? result : { error: result.error });
  }

  router.post('/recommend/:id', RequireRole(CanViewScreening), (req, res) =>
    SendResult(res, rejectionService.RecommendRejection(Number(req.params.id), req.currentUser.id, (req.body || {}).reason)));

  router.post('/withdraw/:id', RequireRole(CanViewScreening), (req, res) =>
    SendResult(res, rejectionService.WithdrawRecommendation(Number(req.params.id))));

  router.get('/pending', RequireRole(CanDecideRejections), (req, res) =>
    SendResult(res, rejectionService.ListPendingRejectionsForHiringManager(req.currentUser.id)));

  router.post('/confirm', RequireRole(CanDecideRejections), (req, res) =>
    SendResult(res, rejectionService.ConfirmRejections((req.body || {}).applicationIds, req.currentUser.id, (req.body || {}).isHold)));

  router.post('/override', RequireRole(CanDecideRejections), (req, res) =>
    SendResult(res, rejectionService.OverrideRejections((req.body || {}).applicationIds, req.currentUser.id, (req.body || {}).note)));

  return router;
}

module.exports = { CreateRejectionRouter };
