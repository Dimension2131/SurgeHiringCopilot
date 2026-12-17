'use strict';

// I serve read-only progress. There is no route that lets a browser create or change an operation.
const express = require('express');
const { RequireSignedInApi } = require('./AccessGuards');

function CreateProgressRouter({ progressService }) {
  const router = express.Router();
  router.use(RequireSignedInApi);
  router.get('/', (req, res) => res.json({ operations: progressService.ListForUser(req.currentUser) }));
  router.get('/:id', (req, res) => {
    const operation = progressService.GetForUser(req.currentUser, req.params.id);
    if (!operation) return res.status(404).json({ error: "That operation doesn't exist." });
    return res.json({ operation });
  });
  return router;
}

module.exports = { CreateProgressRouter };
