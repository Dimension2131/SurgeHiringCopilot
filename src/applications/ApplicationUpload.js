'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const multer = require('multer');

const MaximumCvBytes = 10 * 1024 * 1024;

// I prepare a private upload directory beside the database, never inside the public web folder.
function CreateApplicationUpload(config) {
  const uploadDirectory = path.join(path.dirname(config.databasePath), 'uploads', 'applications');
  fs.mkdirSync(uploadDirectory, { recursive: true });
  return multer({
    storage: multer.diskStorage({
      // I keep every temporary upload in the private application directory.
      destination(req, file, callback) { callback(null, uploadDirectory); },
      // I use a random server-generated name so the visitor cannot choose a path.
      filename(req, file, callback) { callback(null, crypto.randomUUID() + '.upload'); },
    }),
    limits: { fileSize: MaximumCvBytes, files: 1, fields: 0, parts: 1 },
  });
}

module.exports = { CreateApplicationUpload, MaximumCvBytes };
