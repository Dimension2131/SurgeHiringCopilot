'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const multer = require('multer');
const { MaximumPhotoBytes } = require('../config/ProfileRules');

// I work out the private photo folder beside the database, never inside the public web folder.
function ResolvePhotoDirectory(config) {
  return path.resolve(path.dirname(config.databasePath), 'uploads', 'profile-photos');
}

// I prepare the folder and the middleware that receives one photo under a random temporary name.
function CreateProfilePhotoUpload(config) {
  const photoDirectory = ResolvePhotoDirectory(config);
  fs.mkdirSync(photoDirectory, { recursive: true });
  const receivePhoto = multer({
    storage: multer.diskStorage({
      // I keep temporary files in the same private folder as finished photos.
      destination(req, file, callback) { callback(null, photoDirectory); },
      // I choose the name myself, so the visitor cannot choose a path.
      filename(req, file, callback) { callback(null, crypto.randomUUID() + '.upload'); },
    }),
    limits: { fileSize: MaximumPhotoBytes, files: 1, fields: 0, parts: 1 },
  }).single('photo');
  return { photoDirectory, receivePhoto };
}

module.exports = { CreateProfilePhotoUpload };
