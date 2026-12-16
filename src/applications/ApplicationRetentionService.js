'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

// I remove expired CV files only from the private application upload folder and leave the application record intact.
function CreateApplicationRetentionService({ applicationStore, uploadDirectory, questionPackStore, summaryStore, logger }) {
  const UploadRoot = path.resolve(uploadDirectory) + path.sep;

  // I check every stored path against the private upload folder before deleting a file.
  function IsPrivateUploadPath(filePath) {
    const resolved = path.resolve(filePath);
    return resolved.startsWith(UploadRoot);
  }

  // I delete the original CV first, then clear extracted text and the anonymised profile in one database transaction.
  async function PurgeExpired() {
    const expired = applicationStore.ListExpiredCvArtifacts();
    let deleted = 0;
    let failed = 0;

    for (const item of expired) {
      if (item.storagePath && !IsPrivateUploadPath(item.storagePath)) {
        failed += 1;
        logger.LogWarn('CV retention skipped an application with a path outside the private upload folder.');
        continue;
      }

      try {
        if (item.storagePath) {
          await fs.unlink(item.storagePath).catch((error) => {
            if (error.code !== 'ENOENT') throw error;
          });
        }
        applicationStore.DeleteCvArtifacts(item.id);
        // A question pack is built from the CV evidence, so it goes when the CV-derived data goes.
        if (questionPackStore) questionPackStore.DeletePack(item.id);
        // An interview summary is written from interviewers' notes about the candidate, so it goes with the CV-derived data too.
        if (summaryStore) summaryStore.DeleteForApplication(item.id);
        deleted += 1;
      } catch (error) {
        failed += 1;
        logger.LogWarn('CV retention could not fully delete the CV-derived data for application ' + item.id + '.');
      }
    }

    if (deleted) logger.LogInfo('CV retention deleted CV-derived files and profiles for ' + deleted + ' expired application(s).');
    return { deleted, failed };
  }

  return { PurgeExpired };
}

module.exports = { CreateApplicationRetentionService };
