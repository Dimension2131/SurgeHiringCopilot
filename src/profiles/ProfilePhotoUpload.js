'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const multer = require('multer');
const { MaximumPhotoBytes } = require('../config/ProfileRules');

function ResolvePhotoDirectory(config) {
  return path.resolve(path.dirname(config.databasePath), 'uploads', 'profile-photos');
}

function CreateProfilePhotoUpload(config) {
  const photoDirectory = ResolvePhotoDirectory(config);
  fs.mkdirSync(photoDirectory, { recursive: true });
  const receivePhoto = multer({
    storage: multer.diskStorage({
      destination(req, file, callback) { callback(null, photoDirectory); },
      filename(req, file, callback) { callback(null, crypto.randomUUID() + '.upload'); },
    }),
    limits: { fileSize: MaximumPhotoBytes, files: 1, fields: 0, parts: 1 },
  }).single('photo');
  return { photoDirectory, receivePhoto };
}

module.exports = { CreateProfilePhotoUpload };
