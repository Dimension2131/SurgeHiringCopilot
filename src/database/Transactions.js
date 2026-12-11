'use strict';

// I run a few database changes as one unit: either all of them happen or none do. A requisition update
// and its history entry must never be saved separately, otherwise the history could disagree with the
// requisition. If the work reports { ok: false } or throws, everything is rolled back. It lives in its own
// file because more than one store needs it.
function RunInTransaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec(result && result.ok === false ? 'ROLLBACK' : 'COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

module.exports = { RunInTransaction };
