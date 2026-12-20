'use strict';

const { RunInTransaction } = require('./Transactions');
const { ToSqlList, CheckTableIsCurrent } = require('./SchemaHelpers');
const { DefaultInterviewTemplates } = require('../config/DefaultInterviewTemplates');
const { SeniorityLadder, InterviewerKinds } = require('../config/RequestWorkflow');
const { CriteriaSetCodes } = require('../config/InterviewCriteriaSets');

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

function DescribeSetsForComparison(criteriaSets) {
  return criteriaSets.map((set) => [set.code, set.criterionNames || []]).sort((first, second) => (first[0] < second[0] ? -1 : 1));
}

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

function StoredPhasesMatchDefault(storedPhases, defaultPhases) {
  const Describe = (phases) => JSON.stringify(phases.map((phase) => [phase.name, phase.description, phase.interviewerKind, DescribeSetsForComparison(phase.criteriaSets || [])]));
  return Describe(storedPhases) === Describe(defaultPhases);
}

function InsertPhases(db, templateId, phases) {
  const insertPhase = db.prepare('INSERT INTO interview_template_phases (template_id, position, name, description, interviewer_kind) VALUES (?, ?, ?, ?, ?)');
  const insertSet = db.prepare('INSERT INTO interview_template_phase_sets (phase_id, set_code, criterion_names) VALUES (?, ?, ?)');
  phases.forEach((phase, phaseIndex) => {
    const phaseId = Number(insertPhase.run(templateId, phaseIndex + 1, phase.name, phase.description, phase.interviewerKind).lastInsertRowid);
    (phase.criteriaSets || []).forEach((set) => insertSet.run(phaseId, set.code, JSON.stringify(set.criterionNames || [])));
  });
}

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

function ConvertRowToObject(row) {
  return row ? Object.assign({}, row) : undefined;
}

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

    ListActiveTemplates() {
      return statements.listActive.all().map((template) => Object.assign({}, template, { phases: ListPhases(template.id) }));
    },

    FindActiveById(id) {
      return ConvertRowToObject(statements.findActiveById.get(id));
    },
  };
}

module.exports = { CreateInterviewTemplateStore };
