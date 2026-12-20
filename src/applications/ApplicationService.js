'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { ApplicationStatuses, GetCandidateApplicationStatusLabel, GetCandidateApplicationStage } = require('../config/ApplicationWorkflow');
const { ClosureOutcomeLabels } = require('../config/OutcomeMessageRules');

const { PdfMimeType, DocxMimeType, MinimumUsableCvCharacters } = require('./CvDocumentProcessor');

// I keep application submission separate from vacancy publishing so a candidate can only apply to an open vacancy.
function CreateApplicationService({ applicationStore, vacancyStore, applicationQueue, logger, decisionStore, outcomeStore, operationProgressService }) {
  // I use one response shape for expected validation and permission failures.
  function Refuse(status, error) {
    return { ok: false, status, error };
  }

  // I remove an uploaded temporary file whenever validation or saving does not complete.
  async function RemoveUploadedFile(file) {
    if (file && file.path) await fs.unlink(file.path).catch(() => { });
  }

  // I inspect the bytes, not just the browser's file name or content type, before selecting an extractor.
  async function IdentifyCvType(file) {
    const handle = await fs.open(file.path, 'r');
    const header = Buffer.alloc(8);

    try {
      await handle.read(header, 0, header.length, 0);
    } finally {
      await handle.close();
    }

    const extension = path.extname(file.originalname || '').toLowerCase();

    if (extension === '.pdf' && header.subarray(0, 5).toString('ascii') === '%PDF-') {
      return { mimeType: PdfMimeType, extension: '.pdf' };
    }

    if (
      extension === '.docx' &&
      header[0] === 0x50 &&
      header[1] === 0x4b &&
      [0x03, 0x05, 0x07].includes(header[2]) &&
      [0x04, 0x06, 0x08].includes(header[3])
    ) {
      return { mimeType: DocxMimeType, extension: '.docx' };
    }

    return null;
  }

  // I accept one verified CV for one open vacancy and rely on SQLite's unique constraint for the final duplicate check.
  // I never read the CV here: that can take minutes for a scan, so the worker does it after the candidate has their answer.
  async function SubmitApplication(user, vacancyId, file) {
    if (!user || user.role !== 'CANDIDATE') {
      return Refuse(403, 'Only candidate accounts can apply for vacancies.');
    }

    if (!user.emailVerified) {
      return Refuse(403, 'Please verify your email before applying.');
    }

    if (!file) {
      return Refuse(400, 'Choose a PDF or DOCX CV to upload.');
    }

    const vacancy = vacancyStore.FindPublicVacancy(vacancyId);

    if (!vacancy) {
      await RemoveUploadedFile(file);
      return Refuse(404, 'That vacancy is not available.');
    }

    if (file.size > 10 * 1024 * 1024) {
      await RemoveUploadedFile(file);
      return Refuse(413, 'Your CV must be 10 MB or smaller.');
    }

    let type;

    try {
      type = await IdentifyCvType(file);
    } catch (error) {
      await RemoveUploadedFile(file);
      return Refuse(400, 'We could not inspect that CV. Please try another file.');
    }

    if (!type) {
      await RemoveUploadedFile(file);
      return Refuse(400, 'Upload a genuine PDF or DOCX file. DOC files are not accepted.');
    }

    if (applicationStore.HasApplication(user.id, vacancyId)) {
      await RemoveUploadedFile(file);
      return Refuse(409, 'You have already applied for this vacancy. You can only apply once.');
    }

    const storedPath = path.join(path.dirname(file.path), crypto.randomUUID() + type.extension);
    await fs.rename(file.path, storedPath);

    const originalName = path.basename(file.originalname || 'CV' + type.extension)
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .slice(0, 180) || 'CV' + type.extension;

    let saved;

    try {
      saved = applicationStore.CreateApplication({
        requestId: vacancyId,
        candidateId: user.id,
        originalName,
        storagePath: storedPath,
        mimeType: type.mimeType,
        // The upload only validates and stores. The worker reads the CV (text layer, OCR or DOCX) and queues the assessment.
        extractedText: '',
        assessmentStatus: 'PENDING',
        awaitExtraction: true,
      });
    } catch (error) {
      await fs.unlink(storedPath).catch(() => { });
      throw error;
    }

    if (!saved.ok) {
      await fs.unlink(storedPath).catch(() => { });

      if (saved.reason === 'duplicate') {
        return Refuse(409, 'You have already applied for this vacancy. You can only apply once.');
      }

      return Refuse(500, 'Your application could not be saved. Please try again.');
    }

    // The upload has passed the existing file, vacancy, size and duplicate checks and is safely stored. I record
    // that completed synchronous stage, then hand the same operation to the extraction worker without claiming it
    // is still running while the durable queue is waiting.
    if (operationProgressService) {
      try {
        const operationId = operationProgressService.Create({ operationType: 'CV_ASSESSMENT', subjectType: 'APPLICATION', subjectId: saved.id, ownerId: user.id });
        if (operationProgressService.Start(operationId, { stageKey: 'UPLOAD' })) operationProgressService.HandOff(operationId);
      } catch (error) {
        if (logger && typeof logger.LogWarn === 'function') logger.LogWarn('CV progress could not be initialized: ' + error.name);
      }
    }

    if (applicationQueue) applicationQueue.Wake();

    logger.LogInfo('Candidate ' + user.id + ' submitted an application for vacancy ' + vacancyId + '.');

    return {
      ok: true,
      applicationId: saved.id,
      status: ApplicationStatuses.RECEIVED,
      message: GetCandidateApplicationStatusLabel(ApplicationStatuses.RECEIVED) + '.',
    };
  }

  // I return only the candidate's own application details and never expose the stored CV path or extracted text.
  function ListApplications(user) {
    if (!user || user.role !== 'CANDIDATE') {
      return Refuse(403, 'Only candidates can view application status.');
    }

    // An outcome that HR has not sent yet keeps the candidate's label neutral. The outcome store covers decisions and
    // confirmed rejections; the decision store alone is the fallback. Both are optional, so older callers still work.
    const heldSource = outcomeStore || decisionStore;
    const heldApplicationIds = new Set(heldSource ? heldSource.ListHeldOutcomeApplicationIds(user.id) : []);
    // A sent "position filled" or "vacancy withdrawn" message has its own wording, not "Not selected for this role".
    const closureOutcomes = new Map((outcomeStore && outcomeStore.ListReleasedClosureOutcomes ? outcomeStore.ListReleasedClosureOutcomes(user.id) : []).map((row) => [row.applicationId, row.outcome]));
    return {
      ok: true,
      applications: applicationStore.ListForCandidate(user.id).map((application) => ({
        id: application.id,
        vacancyId: application.vacancyId,
        jobTitle: application.jobTitle,
        seniority: application.seniority,
        location: application.location,
        statusLabel: ClosureOutcomeLabels[closureOutcomes.get(application.id)] || GetCandidateApplicationStatusLabel(application.status, heldApplicationIds.has(application.id)),
        stage: GetCandidateApplicationStage(application.status, heldApplicationIds.has(application.id), Boolean(ClosureOutcomeLabels[closureOutcomes.get(application.id)])),
        submittedAt: application.submittedAt,
      })),
    };
  }

  return { SubmitApplication, ListApplications };
}

module.exports = { CreateApplicationService, MinimumUsableCvCharacters };
