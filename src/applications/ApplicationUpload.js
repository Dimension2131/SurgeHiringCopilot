'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const multer = require('multer');

const MaximumCvBytes = 10 * 1024 * 1024;

function CreateApplicationUpload(config) {
  const uploadDirectory = path.join(path.dirname(config.databasePath), 'uploads', 'applications');
  fs.mkdirSync(uploadDirectory, { recursive: true });
  return multer({
    storage: multer.diskStorage({
      destination(req, file, callback) { callback(null, uploadDirectory); },
      filename(req, file, callback) { callback(null, crypto.randomUUID() + '.upload'); },
    }),
    limits: { fileSize: MaximumCvBytes, files: 1, fields: 0, parts: 1 },
  });
}

module.exports = { CreateApplicationUpload, MaximumCvBytes };
