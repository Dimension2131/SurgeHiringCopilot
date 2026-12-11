'use strict';

const express = require('express');
const { RequireSignedInApi, RequireVerifiedCandidate } = require('./AccessGuards');

// I expose only the signed-in candidate's own application status records.
function CreateApplicationRouter({ applicationService }) {
  const router = express.Router();
  router.use(RequireSignedInApi, RequireVerifiedCandidate);
  // I send back only the signed-in candidate's status list.
  router.get('/', (req, res) => {
    const result = applicationService.ListApplications(req.currentUser);
    return res.status(result.ok ? 200 : result.status).json(result.ok ? { applications: result.applications } : { error: result.error });
  });
  return router;
}

module.exports = { CreateApplicationRouter };
