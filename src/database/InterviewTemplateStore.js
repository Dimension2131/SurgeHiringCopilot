'use strict';

// I keep the SQL for interview templates and their phases here. Like the other stores, every value goes in
// through a bound ? parameter, and I create the tables the first time the app runs.
const { RunInTransaction } = require('./Transactions');
const { ToSqlList, CheckTableIsCurrent } = require('./SchemaHelpers');
const { DefaultInterviewTemplates } = require('../config/DefaultInterviewTemplates');
const { SeniorityLadder, InterviewerKinds } = require('../config/RequestWorkflow');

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
    ');'
  );
  CheckTableIsCurrent(db, 'interview_templates', 'seniority');
  CheckTableIsCurrent(db, 'interview_template_phases', 'interviewer_kind');
}

// I fill in the templates from DefaultInterviewTemplates.js, but only when there are none yet. That way the
// very first start gives people something to choose, and later starts never overwrite or duplicate anything.
// A template and all its phases are saved together or not at all.
function AddDefaultTemplatesIfEmpty(db) {
  const existing = db.prepare('SELECT COUNT(*) AS total FROM interview_templates').get();
  if (Number(existing.total) > 0) {
    return;
  }
  const insertTemplate = db.prepare('INSERT INTO interview_templates (name, description, seniority, job_role_id, sort_order) VALUES (?, ?, ?, ?, ?)');
  const findJobRole = db.prepare('SELECT id FROM job_roles WHERE name = ?');
  const insertPhase = db.prepare('INSERT INTO interview_template_phases (template_id, position, name, description, interviewer_kind) VALUES (?, ?, ?, ?, ?)');
  RunInTransaction(db, () => {
    DefaultInterviewTemplates.forEach((template, index) => {
      const jobRole = template.jobRoleName ? findJobRole.get(template.jobRoleName) : null;
      const templateId = Number(insertTemplate.run(
        template.name, template.description, template.seniority || null, jobRole ? jobRole.id : null, index + 1
      ).lastInsertRowid);
      template.phases.forEach((phase, phaseIndex) => {
        insertPhase.run(templateId, phaseIndex + 1, phase.name, phase.description, phase.interviewerKind);
      });
    });
    return { ok: true };
  });
}

// SQLite returns special row objects; I copy each into an ordinary object (empty results stay undefined).
function ConvertRowToObject(row) {
  return row ? Object.assign({}, row) : undefined;
}

// I create the tables, add the default templates on first start, and return the read operations the app
// needs. There is no way to change templates from the website yet, so these only read. The job roles table
// must already exist, because a template can point at one.
function CreateInterviewTemplateStore(db) {
  CreateInterviewTemplateTables(db);
  AddDefaultTemplatesIfEmpty(db);

  const templateColumns = 'SELECT id, name, description, seniority, job_role_id AS jobRoleId FROM interview_templates';
  const statements = {
    listActive: db.prepare(templateColumns + ' WHERE is_active = 1 ORDER BY sort_order, id'),
    findActiveById: db.prepare(templateColumns + ' WHERE id = ? AND is_active = 1'),
    listPhases: db.prepare(
      'SELECT position, name, description, interviewer_kind AS interviewerKind FROM interview_template_phases WHERE template_id = ? ORDER BY position'
    ),
  };

  // I give the phases of one template in order, each with who runs it.
  function ListPhases(templateId) {
    return statements.listPhases.all(templateId).map(ConvertRowToObject);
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
