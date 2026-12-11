'use strict';

const { ApplicationStatuses } = require('../config/ApplicationWorkflow');

// I keep each candidate's submitted CV and application status in a separate table, linked to the vacancy and account.
function CreateApplicationStore(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS vacancy_applications (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' request_id INTEGER NOT NULL REFERENCES hiring_requests(id) ON DELETE CASCADE,' +
    ' candidate_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,' +
    ' cv_original_name TEXT NOT NULL,' +
    ' cv_storage_path TEXT NOT NULL,' +
    ' cv_mime_type TEXT NOT NULL CHECK (cv_mime_type IN (\'application/pdf\', \'application/vnd.openxmlformats-officedocument.wordprocessingml.document\')),' +
    ' cv_text TEXT NOT NULL,' +
    " status TEXT NOT NULL DEFAULT '" + ApplicationStatuses.RECEIVED + "' CHECK (status IN ('" + ApplicationStatuses.RECEIVED + "'))," +
    " submitted_at TEXT NOT NULL DEFAULT (datetime('now'))," +
    ' UNIQUE(candidate_id, request_id)' +
    ');' +
    'CREATE INDEX IF NOT EXISTS idx_vacancy_applications_candidate ON vacancy_applications(candidate_id, submitted_at DESC);'
  );

  const statements = {
    insert: db.prepare('INSERT INTO vacancy_applications (request_id, candidate_id, cv_original_name, cv_storage_path, cv_mime_type, cv_text) VALUES (?, ?, ?, ?, ?, ?)'),
    listForCandidate: db.prepare(
      'SELECT a.id, a.request_id AS vacancyId, r.job_title AS jobTitle, r.seniority, r.location,' +
      ' a.status, a.submitted_at AS submittedAt FROM vacancy_applications a' +
      ' JOIN hiring_requests r ON r.id = a.request_id WHERE a.candidate_id = ? ORDER BY a.submitted_at DESC, a.id DESC'
    ),
    findForCandidate: db.prepare('SELECT id FROM vacancy_applications WHERE candidate_id = ? AND request_id = ?'),
  };

  // I save the application once; the unique database constraint closes the race between two simultaneous submissions.
  // I return a duplicate result instead of turning a second submission into a server error.
  function CreateApplication(application) {
    try {
      const result = statements.insert.run(application.requestId, application.candidateId, application.originalName,
        application.storagePath, application.mimeType, application.extractedText);
      return { ok: true, id: Number(result.lastInsertRowid) };
    } catch (error) {
      if (/UNIQUE constraint failed: vacancy_applications\.candidate_id, vacancy_applications\.request_id/i.test(String(error.message))) {
        return { ok: false, reason: 'duplicate' };
      }
      throw error;
    }
  }

  return {
    CreateApplication,
    // I list the status cards for one candidate without returning private CV fields.
    ListForCandidate(candidateId) { return statements.listForCandidate.all(candidateId).map((row) => Object.assign({}, row)); },
    // I check for an existing candidate and vacancy pair before doing expensive document extraction.
    HasApplication(candidateId, requestId) { return Boolean(statements.findForCandidate.get(candidateId, requestId)); },
  };
}

module.exports = { CreateApplicationStore };
