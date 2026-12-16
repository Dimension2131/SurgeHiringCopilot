'use strict';

const express = require('express');
const { RequireSignedInApi } = require('./AccessGuards');
const { CanViewScreening } = require('../config/ScreeningPermissions');
const { CanDecideRejections } = require('../applications/RejectionService');

// I expose HR's recommend and withdraw actions, and the hiring manager's list and batch decisions.
function CreateRejectionRouter({ rejectionService }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  // I build a guard from a rule about roles.
  function RequireRole(isAllowed) {
    return (req, res, next) => (isAllowed(req.currentUser.role) ? next() : res.status(403).json({ error: "You don't have access to that." }));
  }

  // I send a service result back as it is.
  function SendResult(res, result) {
    return res.status(result.status).json(result.ok ? result : { error: result.error });
  }

  // I take HR's recommendation for one application.
  router.post('/recommend/:id', RequireRole(CanViewScreening), (req, res) =>
    SendResult(res, rejectionService.RecommendRejection(Number(req.params.id), req.currentUser.id, (req.body || {}).reason)));

  // I let HR withdraw it.
  router.post('/withdraw/:id', RequireRole(CanViewScreening), (req, res) =>
    SendResult(res, rejectionService.WithdrawRecommendation(Number(req.params.id))));

  // I list what is waiting for the signed-in person.
  router.get('/pending', RequireRole(CanDecideRejections), (req, res) =>
    SendResult(res, rejectionService.ListPendingRejectionsForHiringManager(req.currentUser.id)));

  // I confirm a batch.
  router.post('/confirm', RequireRole(CanDecideRejections), (req, res) =>
    SendResult(res, rejectionService.ConfirmRejections((req.body || {}).applicationIds, req.currentUser.id, (req.body || {}).isHold)));

  // I override a batch.
  router.post('/override', RequireRole(CanDecideRejections), (req, res) =>
    SendResult(res, rejectionService.OverrideRejections((req.body || {}).applicationIds, req.currentUser.id, (req.body || {}).note)));

  return router;
}

module.exports = { CreateRejectionRouter };
