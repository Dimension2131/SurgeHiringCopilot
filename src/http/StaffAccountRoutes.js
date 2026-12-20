'use strict';

const express = require('express');
const { Roles } = require('../config/Roles');

function CreateStaffAccountRouter({ staffAccounts, logger }) {
  const router = express.Router();
  router.use((req, res, next) => {
    if (!req.currentUser) return res.status(401).json({ error: "You're not signed in." });
    if (req.currentUser.role !== Roles.IT_ADMIN) return res.status(403).json({ error: 'Only IT administrators can manage accounts.' });
    return next();
  });
  function SendResult(req, res, result) {
    if (result.ok && req.method !== 'GET') logger.LogInfo(req.currentUser.username + ': ' + req.method + ' /api/users' + req.path);
    res.status(result.ok ? 200 : result.status).json(result);
  }
  router.get('/', (req, res) => SendResult(req, res, staffAccounts.List()));
  router.post('/', async (req, res) => SendResult(req, res, await staffAccounts.Create(req.body || {})));
  router.patch('/:username', (req, res) => SendResult(req, res, staffAccounts.Update(req.currentUser, req.params.username, req.body || {})));
  router.post('/:username/reset-password', async (req, res) => SendResult(req, res, await staffAccounts.ResetPassword(req.currentUser, req.params.username)));
  router.post('/:username/active', (req, res) => SendResult(req, res, staffAccounts.SetActive(req.currentUser, req.params.username, req.body.isActive === true)));
  return router;
}

module.exports = { CreateStaffAccountRouter };
