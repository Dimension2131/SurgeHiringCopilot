'use strict';

const express = require('express');
const { RequireSignedInApi } = require('./Middleware');

// Builds the router for interview templates, mounted at /api/interview-templates. For now it has one route,
// which lists the templates so the hiring request form can offer them. The rules about who may see them are
// in the service; this only passes the answer on.
function CreateInterviewTemplateRouter({ templateService }) {
  const router = express.Router();
  router.use(RequireSignedInApi);

  // Lists the active templates, each with its phases in order.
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
