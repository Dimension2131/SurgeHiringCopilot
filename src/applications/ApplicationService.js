
'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { ApplicationStatuses, GetCandidateApplicationStatusLabel } = require('../config/ApplicationWorkflow');

const PdfMimeType = 'application/pdf';
const DocxMimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

// I keep application submission separate from vacancy publishing so a candidate can only apply to an open vacancy.
function CreateApplicationService({ applicationStore, vacancyStore, logger }) {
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

  // I extract DOCX text locally with Mammoth and leave the original file available for later phases.
  async function ExtractDocxText(filePath) {
    const mammoth = require('mammoth');
    const result = await mammoth.extractRawText({ path: filePath });
    return result.value || '';
  }

  // I extract PDF text locally page by page and disable PDF JavaScript evaluation while parsing untrusted uploads.

  async function ExtractPdfText(filePath) {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const fileData = await fs.readFile(filePath);

    // PDF.js requires a Uint8Array, not a Node.js Buffer.
    const data = new Uint8Array(fileData);

    // Keep the loading task so we can destroy it correctly.
    const loadingTask = pdfjs.getDocument({
      data,
      isEvalSupported: false,
      useSystemFonts: true
    });

    const document = await loadingTask.promise;
    const pages = [];

    try {
      for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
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
      // Destroy the loading task, not the document proxy.
      await loadingTask.destroy();
    }

    return pages.join('\n').replaceAll('\u0000', '');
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

    let extractedText;

    try {
      extractedText = type.extension === '.docx'
        ? await ExtractDocxText(file.path)
        : await ExtractPdfText(file.path);
    } catch (error) {
      logger.LogWarn(
        'CV text extraction failed for candidate ' +
        user.id +
        ' and vacancy ' +
        vacancyId +
        ': ' +
        error.message
      );

      await RemoveUploadedFile(file);
      return Refuse(400, 'We could not read that CV. Please check the file and try again.');
    }

    const storedPath = path.join(
      path.dirname(file.path),
      crypto.randomUUID() + type.extension
    );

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

    logger.LogInfo(
      'Candidate ' + user.id + ' submitted an application for vacancy ' + vacancyId + '.'
    );

    return {
      ok: true,
      applicationId: saved.id,
      status: ApplicationStatuses.RECEIVED,
      message: GetCandidateApplicationStatusLabel(ApplicationStatuses.RECEIVED) + '.'
    };
  }

  // I return only the candidate's own application details and never expose the stored CV path or extracted text.
  function ListApplications(user) {
    if (!user || user.role !== 'CANDIDATE') {
      return Refuse(403, 'Only candidates can view application status.');
    }

    return {
      ok: true,
      applications: applicationStore.ListForCandidate(user.id).map((application) => ({
        id: application.id,
        vacancyId: application.vacancyId,
        jobTitle: application.jobTitle,
        seniority: application.seniority,
        location: application.location,
        status: application.status,
        statusLabel: GetCandidateApplicationStatusLabel(application.status),
        submittedAt: application.submittedAt,
      }))
    };
  }

  return { SubmitApplication, ListApplications };
}

module.exports = { CreateApplicationService };