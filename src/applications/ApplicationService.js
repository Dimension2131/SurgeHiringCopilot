'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { ApplicationStatuses, GetCandidateApplicationStatusLabel } = require('../config/ApplicationWorkflow');
const { ClosureOutcomeLabels } = require('../config/OutcomeMessageRules');

const PdfMimeType = 'application/pdf';
const DocxMimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const MinimumUsableCvCharacters = 20;
const ExecFile = promisify(execFile);

// I keep application submission separate from vacancy publishing so a candidate can only apply to an open vacancy.
function CreateApplicationService({ applicationStore, vacancyStore, applicationQueue, logger, decisionStore, outcomeStore }) {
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

  // I extract DOCX text locally and keep the original file private for the agreed retention period.
  async function ExtractDocxText(filePath) {
    const mammoth = require('mammoth');
    const result = await mammoth.extractRawText({ path: filePath });
    return result.value || '';
  }

  // I run local OCR on a PDF page only when its text layer contains almost no readable text.
  async function ExtractPdfOcrText(filePath, pageCount) {
    const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'surge-cv-ocr-'));
    const pdfToPpm = process.env.PDFTOPPM_PATH || 'pdftoppm';
    const tesseract = process.env.TESSERACT_PATH || 'tesseract';
    const language = process.env.TESSERACT_LANG || 'eng';
    const pages = [];

    try {
      for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
        const outputBase = path.join(temporaryDirectory, 'page-' + pageNumber);
        await ExecFile(pdfToPpm, [
          '-f', String(pageNumber), '-l', String(pageNumber), '-singlefile', '-r', '180', '-png', filePath, outputBase,
        ], { timeout: 120000, maxBuffer: 1024 * 1024 });

        const imagePath = outputBase + '.png';
        const result = await ExecFile(tesseract, [imagePath, 'stdout', '-l', language], {
          timeout: 120000,
          maxBuffer: 5 * 1024 * 1024,
        });
        pages.push(result.stdout || '');
      }
    } finally {
      await fs.rm(temporaryDirectory, { recursive: true, force: true });
    }

    return pages.join('\n').replaceAll('\u0000', '');
  }

  // I prefer the local PDF text layer, then use local OCR before any text can be sent to Gemini.
  async function ExtractPdfText(filePath) {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const fileData = await fs.readFile(filePath);
    const data = new Uint8Array(fileData);
    const loadingTask = pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: true });
    const document = await loadingTask.promise;
    const pageCount = document.numPages;
    const pages = [];

    try {
      for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
        const page = await document.getPage(pageNumber);
        const content = await page.getTextContent();
        pages.push(
          content.items
            .map((item) => typeof item.str === 'string' ? item.str : '')
            .filter(Boolean)
            .join(' ')
        );
        page.cleanup();
      }
    } finally {
      await loadingTask.destroy();
    }

    const extractedText = pages.join('\n').replaceAll('\u0000', '');
    if (extractedText.replace(/\s/g, '').length >= MinimumUsableCvCharacters) return extractedText;

    // I never send an original scanned PDF to Gemini. If local OCR is unavailable, the application goes to manual review.
    return ExtractPdfOcrText(filePath, pageCount);
  }

  // I accept one verified CV for one open vacancy and rely on SQLite's unique constraint for the final duplicate check.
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

    let extractedText = '';
    let manualReviewReason = null;

    try {
      extractedText = type.extension === '.docx'
        ? await ExtractDocxText(file.path)
        : await ExtractPdfText(file.path);
      if (extractedText.trim().length < MinimumUsableCvCharacters) {
        manualReviewReason = 'The CV did not produce enough readable text for a safe automated assessment.';
      }
    } catch (error) {
      logger.LogWarn(
        'Local CV extraction or OCR could not complete for candidate ' + user.id + ' and vacancy ' + vacancyId +
        '. The application will be kept for manual review.'
      );
      manualReviewReason = 'The CV could not be read by the local extractors; manual review is required.';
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
        extractedText,
        assessmentStatus: manualReviewReason ? 'MANUAL_REVIEW' : 'PENDING',
        assessmentError: manualReviewReason,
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

    if (!manualReviewReason && applicationQueue) applicationQueue.Wake();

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
        submittedAt: application.submittedAt,
      })),
    };
  }

  return { SubmitApplication, ListApplications };
}

module.exports = { CreateApplicationService, MinimumUsableCvCharacters };
