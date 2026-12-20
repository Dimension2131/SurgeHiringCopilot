'use strict';

const express = require('express');
const { RequireSignedInApi } = require('./AccessGuards');

function CreateInterviewTemplateRouter({ templateService }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  router.get('/', (req, res) => {
    const result = templateService.ListTemplatesFor(req.currentUser);
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    return res.json({ templates: result.templates });
  });

  return router;
}

module.exports = { CreateInterviewTemplateRouter };
