'use strict';

const express = require('express');
const { RequireSignedInApi } = require('./AccessGuards');
const { CanEditStaffProfile } = require('../config/ProfileRules');

function SendServiceResult(res, result) {
  const payload = Object.assign({}, result);
  delete payload.ok;
  delete payload.status;
  return res.status(result.ok ? 200 : result.status).json(payload);
}

function CreateProfileRouter({ profileService, receivePhoto }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  router.get('/', (req, res) => SendServiceResult(res, profileService.GetProfile(req.currentUser)));
  router.put('/', (req, res) => SendServiceResult(res, profileService.SaveDetails(req.currentUser, req.body || {})));

  router.get('/photo', (req, res, next) => {
    const result = profileService.FindPhoto(req.currentUser);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    res.type(result.mimeType);
    return res.sendFile(result.fileName, { root: result.directory, cacheControl: false }, (error) => {
      if (!error || res.headersSent) return;
      if (error.code === 'ENOENT' || error.status === 404) res.status(404).json({ error: 'There is no photo.' });
      else next(error);
    });
  });

  function RequireStaff(req, res, next) {
    if (!CanEditStaffProfile(req.currentUser.role)) return res.status(403).json({ error: 'Only staff accounts can change these details.' });
    return next();
  }

  function ReceivePhotoUpload(req, res, next) {
    receivePhoto(req, res, (error) => {
      if (!error) return next();
      if (error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Your photo must be 2 MB or smaller.' });
      if (error.name === 'MulterError') return res.status(400).json({ error: 'Upload one photo only.' });
      return next(error);
    });
  }

  router.post('/photo', RequireStaff, ReceivePhotoUpload, async (req, res, next) => {
    try {
      return SendServiceResult(res, await profileService.SavePhoto(req.currentUser, req.file));
    } catch (error) { return next(error); }
  });

  router.delete('/photo', async (req, res, next) => {
    try {
      return SendServiceResult(res, await profileService.RemovePhoto(req.currentUser));
    } catch (error) { return next(error); }
  });

  return router;
}

module.exports = { CreateProfileRouter };
