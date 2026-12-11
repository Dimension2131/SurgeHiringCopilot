'use strict';

const express = require('express');
const { RequireSignedInApi } = require('./AccessGuards');

// I build the router for interview templates, mounted at /api/interview-templates. For now it has one route,
// which lists the templates so the job requisition form can offer them. The rules about who may see them
// are in the service; I only pass the answer on.
function CreateInterviewTemplateRouter({ templateService }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  // I list the active templates, each with its phases in order.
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
