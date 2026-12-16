'use strict';

// I keep the SQL for interview templates and their phases here. Like the other stores, every value goes in
// through a bound ? parameter, and I create the tables the first time the app runs.
const { RunInTransaction } = require('./Transactions');
const { ToSqlList, CheckTableIsCurrent } = require('./SchemaHelpers');
const { DefaultInterviewTemplates } = require('../config/DefaultInterviewTemplates');
const { SeniorityLadder, InterviewerKinds } = require('../config/RequestWorkflow');
const { CriteriaSetCodes } = require('../config/InterviewCriteriaSets');

// Older databases call the last phase's runner HIRING_MANAGER. SQLite cannot change a CHECK in place, so I
// copy the phases into a new table with the current list and rename that value on the way.
function UpgradeRunnerKindRule(db) {
  const table = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'interview_template_phases'").get();
  if (!table.sql.includes("'HIRING_MANAGER'")) return;
  const createCopy = table.sql
    .replace(/CHECK \(interviewer_kind IN \([^)]*\)\)/, 'CHECK (interviewer_kind IN (' + ToSqlList(Object.values(InterviewerKinds)) + '))')
    .replace(/^CREATE TABLE "?interview_template_phases"?/, 'CREATE TABLE interview_template_phases_upgraded');
  RunInTransaction(db, () => {
    db.exec(createCopy);
    db.exec('INSERT INTO interview_template_phases_upgraded (id, template_id, position, name, description, interviewer_kind)' +
      " SELECT id, template_id, position, name, description, CASE interviewer_kind WHEN 'HIRING_MANAGER' THEN 'PROJECT_LEAD' ELSE interviewer_kind END FROM interview_template_phases;");
    db.exec('DROP TABLE interview_template_phases;');
    db.exec('ALTER TABLE interview_template_phases_upgraded RENAME TO interview_template_phases;');
    return { ok: true };
  });
}

// I create the two tables: one row per template, and one row per phase in a template. A template can be
// tied to a seniority level and/or a job role (empty means "fits any"), and a phase says who runs it. A
// phase's position says where it comes in the order (1, 2, 3...), and a template can never have two phases
// at the same position.
function CreateInterviewTemplateTables(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS interview_templates (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' name TEXT NOT NULL UNIQUE COLLATE NOCASE,' +
    ' description TEXT NOT NULL,' +
    ' seniority TEXT CHECK (seniority IN (' + ToSqlList(SeniorityLadder) + ')),' +
    ' job_role_id INTEGER REFERENCES job_roles(id),' +
    ' sort_order INTEGER NOT NULL DEFAULT 0,' +
    ' is_active INTEGER NOT NULL DEFAULT 1' +
    ');' +
    'CREATE TABLE IF NOT EXISTS interview_template_phases (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' template_id INTEGER NOT NULL REFERENCES interview_templates(id),' +
    ' position INTEGER NOT NULL CHECK (position >= 1),' +
    ' name TEXT NOT NULL,' +
    ' description TEXT NOT NULL,' +
    ' interviewer_kind TEXT NOT NULL CHECK (interviewer_kind IN (' + ToSqlList(Object.values(InterviewerKinds)) + ')),' +
    ' UNIQUE (template_id, position)' +
    ');' +
    'CREATE TABLE IF NOT EXISTS interview_template_phase_sets (' +
    ' id INTEGER PRIMARY KEY AUTOINCREMENT,' +
    ' phase_id INTEGER NOT NULL REFERENCES interview_template_phases(id) ON DELETE CASCADE,' +
    ' set_code TEXT NOT NULL CHECK (set_code IN (' + ToSqlList(Object.values(CriteriaSetCodes)) + ')),' +
    " criterion_names TEXT NOT NULL DEFAULT '[]'," +
    ' UNIQUE (phase_id, set_code)' +
    ');'
  );
  CheckTableIsCurrent(db, 'interview_templates', 'seniority');
  CheckTableIsCurrent(db, 'interview_template_phase_sets', 'criterion_names');
  CheckTableIsCurrent(db, 'interview_template_phases', 'interviewer_kind');
  UpgradeRunnerKindRule(db);
}

// I turn a phase's stored criteria sets into plain data, in a fixed order, so a stored template and a default
// template can be compared with one text check.
function DescribeSetsForComparison(criteriaSets) {
  return criteriaSets.map((set) => [set.code, set.criterionNames || []]).sort((first, second) => (first[0] < second[0] ? -1 : 1));
}

// I read one template's phases and their criteria sets back from the database in the same shape as the default
// templates, which is what the comparison below needs.
function ReadStoredPhases(db, templateId) {
  const phases = db.prepare('SELECT id, name, description, interviewer_kind AS interviewerKind FROM interview_template_phases WHERE template_id = ? ORDER BY position').all(templateId);
  const findSets = db.prepare('SELECT set_code AS code, criterion_names AS criterionNames FROM interview_template_phase_sets WHERE phase_id = ?');
  return phases.map((phase) => ({
    name: phase.name,
    description: phase.description,
    interviewerKind: phase.interviewerKind,
    criteriaSets: findSets.all(phase.id).map((set) => ({ code: set.code, criterionNames: JSON.parse(set.criterionNames) })),
  }));
}

// I say whether the phases saved in the database are exactly the phases in the default template.
function StoredPhasesMatchDefault(storedPhases, defaultPhases) {
  const Describe = (phases) => JSON.stringify(phases.map((phase) => [phase.name, phase.description, phase.interviewerKind, DescribeSetsForComparison(phase.criteriaSets || [])]));
  return Describe(storedPhases) === Describe(defaultPhases);
}

// I write a template's phases and the criteria sets of each phase. I must be called inside a transaction.
function InsertPhases(db, templateId, phases) {
  const insertPhase = db.prepare('INSERT INTO interview_template_phases (template_id, position, name, description, interviewer_kind) VALUES (?, ?, ?, ?, ?)');
  const insertSet = db.prepare('INSERT INTO interview_template_phase_sets (phase_id, set_code, criterion_names) VALUES (?, ?, ?)');
  phases.forEach((phase, phaseIndex) => {
    const phaseId = Number(insertPhase.run(templateId, phaseIndex + 1, phase.name, phase.description, phase.interviewerKind).lastInsertRowid);
    (phase.criteriaSets || []).forEach((set) => insertSet.run(phaseId, set.code, JSON.stringify(set.criterionNames || [])));
  });
}

// I keep the default templates in step with DefaultInterviewTemplates.js on every start. A default template that
// is missing is added. One that exists keeps its id (so requisitions that chose it still point at it) and is
// updated in place: its description is refreshed and, only when its phases differ from the defaults, the phases
// and their criteria sets are replaced. A template that already matches is left alone, so restarting never
// changes anything. Bookings store a phase position, not a phase id, so they survive the replacement; a booking
// made under an older phase list now shows the phase that sits at its position, and it can be scored only if
// that phase's criteria are set. Each template is changed in one transaction, so a failure leaves it as it was.
function SyncDefaultTemplates(db) {
  const findByName = db.prepare('SELECT id FROM interview_templates WHERE name = ?');
  const insertTemplate = db.prepare('INSERT INTO interview_templates (name, description, seniority, job_role_id, sort_order) VALUES (?, ?, ?, ?, ?)');
  const updateTemplate = db.prepare('UPDATE interview_templates SET description = ?, seniority = ?, sort_order = ? WHERE id = ?');
  const findJobRole = db.prepare('SELECT id FROM job_roles WHERE name = ?');
  const deleteSets = db.prepare('DELETE FROM interview_template_phase_sets WHERE phase_id IN (SELECT id FROM interview_template_phases WHERE template_id = ?)');
  const deletePhases = db.prepare('DELETE FROM interview_template_phases WHERE template_id = ?');
  DefaultInterviewTemplates.forEach((template, index) => {
    RunInTransaction(db, () => {
      const existing = findByName.get(template.name);
      if (!existing) {
        const jobRole = template.jobRoleName ? findJobRole.get(template.jobRoleName) : null;
        const templateId = Number(insertTemplate.run(template.name, template.description, template.seniority || null, jobRole ? jobRole.id : null, index + 1).lastInsertRowid);
        InsertPhases(db, templateId, template.phases);
        return { ok: true };
      }
      const templateId = Number(existing.id);
      updateTemplate.run(template.description, template.seniority || null, index + 1, templateId);
      if (!StoredPhasesMatchDefault(ReadStoredPhases(db, templateId), template.phases)) {
        deleteSets.run(templateId);
        deletePhases.run(templateId);
        InsertPhases(db, templateId, template.phases);
      }
      return { ok: true };
    });
  });
}

// SQLite returns special row objects; I copy each into an ordinary object (empty results stay undefined).
function ConvertRowToObject(row) {
  return row ? Object.assign({}, row) : undefined;
}

// I create the tables, bring the default templates up to date on every start, and return the read operations the app
// needs. There is no way to change templates from the website yet, so these only read. The job roles table
// must already exist, because a template can point at one.
function CreateInterviewTemplateStore(db) {
  CreateInterviewTemplateTables(db);
  SyncDefaultTemplates(db);

  const templateColumns = 'SELECT id, name, description, seniority, job_role_id AS jobRoleId FROM interview_templates';
  const statements = {
    listActive: db.prepare(templateColumns + ' WHERE is_active = 1 ORDER BY sort_order, id'),
    findActiveById: db.prepare(templateColumns + ' WHERE id = ? AND is_active = 1'),
    listPhases: db.prepare(
      'SELECT id, position, name, description, interviewer_kind AS interviewerKind FROM interview_template_phases WHERE template_id = ? ORDER BY position'
    ),
    listPhaseSets: db.prepare('SELECT set_code AS code, criterion_names AS criterionNames FROM interview_template_phase_sets WHERE phase_id = ? ORDER BY id'),
  };

  // I give the phases of one template in order, each with who runs it and the criteria sets it scores. A phase
  // with no sets is not scored. An empty "criterionNames" list means the whole set.
  function ListPhases(templateId) {
    return statements.listPhases.all(templateId).map((phase) => ({
      position: phase.position,
      name: phase.name,
      description: phase.description,
      interviewerKind: phase.interviewerKind,
      criteriaSets: statements.listPhaseSets.all(phase.id).map((set) => ({ code: set.code, criterionNames: JSON.parse(set.criterionNames) })),
    }));
  }

  return {
    ListPhases,

    // I list every active template with its phases and its seniority and job role tags, in the order they
    // should appear in a dropdown. The job requisition form uses the tags to show only templates that fit.
    ListActiveTemplates() {
      return statements.listActive.all().map((template) => Object.assign({}, template, { phases: ListPhases(template.id) }));
    },

    // I find one template, but only if it is still active (undefined otherwise). I use it to make sure a
    // requisition can only be saved with a template that really exists and is still on offer.
    FindActiveById(id) {
      return ConvertRowToObject(statements.findActiveById.get(id));
    },
  };
}

module.exports = { CreateInterviewTemplateStore };
