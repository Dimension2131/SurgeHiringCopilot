'use strict';

const { RunInTransaction } = require('./Transactions');

// A person's review of a CV that could not be assessed automatically. The application row is never changed.
// The tables are created by ApplicationStore, because its queries read them.
function EnsureManualReviewTables(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS application_manual_reviews (' +
    ' application_id INTEGER PRIMARY KEY REFERENCES vacancy_applications(id) ON DELETE CASCADE,' +
    " status TEXT NOT NULL CHECK (status IN ('IN_PROGRESS', 'COMPLETED'))," +
    ' reviewer_id INTEGER NOT NULL,' +
    " updated_at TEXT NOT NULL DEFAULT (datetime('now'))," +
    ' completed_at TEXT' +
    ');' +
    'CREATE TABLE IF NOT EXISTS application_manual_judgements (' +
    ' application_id INTEGER NOT NULL REFERENCES vacancy_applications(id) ON DELETE CASCADE,' +
    ' skill_name TEXT NOT NULL,' +
    " judgement TEXT NOT NULL CHECK (judgement IN ('MET', 'PARTIAL', 'NOT_FOUND'))," +
    " evidence TEXT NOT NULL DEFAULT ''," +
    ' page INTEGER,' +
    " justification TEXT NOT NULL DEFAULT ''," +
    ' PRIMARY KEY (application_id, skill_name)' +
    ');' +
    'CREATE TABLE IF NOT EXISTS application_cv_view_audit (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' application_id INTEGER NOT NULL REFERENCES vacancy_applications(id) ON DELETE CASCADE,' +
    ' actor_id INTEGER NOT NULL,' +
    ' reason_code TEXT NOT NULL,' +
    ' page INTEGER,' +
    " viewed_at TEXT NOT NULL DEFAULT (datetime('now'))" +
    ');'
  );
}

// ApplicationStore must be created before this store.
function CreateManualReviewStore(db) {
  const statements = {
    application: db.prepare('SELECT id AS applicationId, request_id AS vacancyId, status, assessment_status AS assessmentStatus, cv_storage_path AS storagePath,' +
      ' cv_mime_type AS mimeType, cv_text AS cvText, cv_retention_deleted_at AS deletedAt, assessment_error AS reason FROM vacancy_applications WHERE id = ?'),
    review: db.prepare('SELECT status, reviewer_id AS reviewerId, completed_at AS completedAt FROM application_manual_reviews WHERE application_id = ?'),
    judgements: db.prepare('SELECT skill_name AS skillName, judgement, evidence, page, justification FROM application_manual_judgements WHERE application_id = ?'),
    saveReview: db.prepare("INSERT INTO application_manual_reviews (application_id, status, reviewer_id, completed_at) VALUES (?, ?, ?, CASE WHEN ? = 'COMPLETED' THEN datetime('now') END)" +
      " ON CONFLICT(application_id) DO UPDATE SET status = excluded.status, reviewer_id = excluded.reviewer_id, completed_at = excluded.completed_at, updated_at = datetime('now')"),
    clearJudgements: db.prepare('DELETE FROM application_manual_judgements WHERE application_id = ?'),
    addJudgement: db.prepare('INSERT INTO application_manual_judgements (application_id, skill_name, judgement, evidence, page, justification) VALUES (?, ?, ?, ?, ?, ?)'),
    saveScore: db.prepare('INSERT INTO application_profiles (application_id, profile_json, judgements_json, must_have_coverage, overall_score) VALUES (?, ?, ?, ?, ?)' +
      ' ON CONFLICT(application_id) DO UPDATE SET judgements_json = excluded.judgements_json, must_have_coverage = excluded.must_have_coverage,' +
      " overall_score = excluded.overall_score, assessed_at = datetime('now')"),
    clearScore: db.prepare('DELETE FROM application_profiles WHERE application_id = ?'),
    audit: db.prepare('INSERT INTO application_cv_view_audit (application_id, actor_id, reason_code, page) VALUES (?, ?, ?, ?)'),
    viewed: db.prepare('SELECT 1 FROM application_cv_view_audit WHERE application_id = ? AND actor_id = ? LIMIT 1'),
  };
  const Plain = (row) => (row ? Object.assign({}, row) : null);

  return {
    FindApplication(id) { return Plain(statements.application.get(id)); },
    FindReview(id) {
      const review = Plain(statements.review.get(id));
      return { status: review ? review.status : 'NOT_STARTED', reviewerId: review ? review.reviewerId : null, judgements: statements.judgements.all(id).map(Plain) };
    },
    RecordView(id, actorId, reasonCode, page = null) { statements.audit.run(id, actorId, reasonCode, page); },
    HasViewed(id, actorId) { return Boolean(statements.viewed.get(id, actorId)); },
    // A draft has no score and no rank. A completed review writes the score where ranking already looks.
    Save(id, reviewerId, judgements, score) {
      return RunInTransaction(db, () => {
        const status = score ? 'COMPLETED' : 'IN_PROGRESS';
        statements.saveReview.run(id, status, reviewerId, status);
        statements.clearJudgements.run(id);
        for (const item of judgements) statements.addJudgement.run(id, item.skillName, item.judgement, item.evidence, item.page, item.justification);
        if (score) {
          const emptyProfile = JSON.stringify({ qualifications: [], experience: [], skills: [], otherSkills: [] });
          statements.saveScore.run(id, emptyProfile, JSON.stringify(score.judgements), score.mustHaveCoverage, score.overallScore);
        } else statements.clearScore.run(id);
        return { ok: true };
      });
    },
  };
}

module.exports = { CreateManualReviewStore, EnsureManualReviewTables };
