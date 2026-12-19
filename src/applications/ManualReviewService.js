'use strict';

const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { CalculateApplicationScore, IsCvAssessableCriterion } = require('./ApplicationScoring');
const { ExtractPdfPages } = require('./PdfPageExtractor');
const { PdfMimeType } = require('./CvDocumentProcessor');
const { ApplicationStatuses } = require('../config/ApplicationWorkflow');

const ViewReasons = Object.freeze({ SCORE: 'Read the CV to score it', CHECK_FLAG: 'Check why it was flagged', OTHER: 'Other review need' });
const Blocked = new Set(['MALWARE', 'MALWARE_SCAN_FAILED']);
const Refuse = (status, error) => ({ ok: false, status, error });

// I draw one PDF page as a picture, so the browser never receives the candidate's file.
async function RenderPage(filePath, page, pdftoppm) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'surge-view-'));
  try {
    const base = path.join(directory, 'page');
    await new Promise((resolve, reject) => execFile(pdftoppm, ['-f', String(page), '-l', String(page), '-singlefile', '-png', '-scale-to', '1600', filePath, base],
      { timeout: 30000, windowsHide: true }, (error) => (error ? reject(error) : resolve())));
    return await fs.readFile(base + '.png');
  } finally {
    await fs.rm(directory, { recursive: true, force: true }).catch(() => { });
  }
}

// renderer is an optional async (filePath, page) => PNG bytes. Without it I fall back to the pdftoppm program.
function CreateManualReviewService({ store, vacancyStore, extractionStore, pdftoppmPath = 'pdftoppm', maxPages = 30, renderer = null }) {
  // Only an open vacancy's CV that was set aside for a person, and is still retained, can be reviewed.
  function Load(applicationId) {
    const application = store.FindApplication(applicationId);
    if (!application || !vacancyStore.FindPublicVacancy(application.vacancyId)) return Refuse(404, 'That application was not found.');
    if (application.assessmentStatus !== 'MANUAL_REVIEW') return Refuse(409, 'This application is not in manual review.');
    if (application.deletedAt) return Refuse(410, 'The CV is no longer kept.');
    return { ok: true, application, flags: extractionStore.ListSecurityFlags(applicationId) };
  }

  const Criteria = (vacancyId) => vacancyStore.ListRubric(vacancyId).filter(IsCvAssessableCriterion);
  const IsBlocked = (flags) => flags.some((flag) => Blocked.has(flag.type));

  function CheckView(applicationId, reasonCode) {
    if (!Object.hasOwn(ViewReasons, reasonCode)) return Refuse(400, 'Choose why you are opening this CV.');
    const loaded = Load(applicationId);
    if (!loaded.ok) return loaded;
    if (IsBlocked(loaded.flags)) return Refuse(403, 'This file did not pass the virus check, so it cannot be opened here.');
    return loaded;
  }

  // I open a review: the reasons, the skills to judge and any saved draft. No CV content is returned here.
  function GetReview(applicationId) {
    const loaded = Load(applicationId);
    if (!loaded.ok) return loaded;
    const review = store.FindReview(applicationId);
    return {
      ok: true, status: 200, reason: loaded.application.reason, flags: loaded.flags, canView: !IsBlocked(loaded.flags), viewReasons: ViewReasons,
      reviewStatus: review.status, judgements: review.judgements,
      skills: Criteria(loaded.application.vacancyId).map((item) => ({ name: item.name, category: item.category })),
    };
  }

  // Every look at the CV is written down first.
  async function OpenCv(applicationId, actorId, reasonCode) {
    const loaded = CheckView(applicationId, reasonCode);
    if (!loaded.ok) return loaded;
    const { application } = loaded;
    store.RecordView(applicationId, actorId, reasonCode);
    const view = { ok: true, status: 200, pageCount: 0, text: application.cvText || '' };
    if (application.mimeType === PdfMimeType) {
      try {
        view.pageCount = (await ExtractPdfPages(application.storagePath, { maxPages })).pageCount;
      } catch (error) {
        view.notice = 'The pages could not be shown (' + (error.cvCategory || 'error') + ').';
      }
    } else view.notice = 'Word files cannot be shown as pages. This is the extracted text, which can include content the document hides.';
    return view;
  }

  async function GetPage(applicationId, actorId, reasonCode, page) {
    const loaded = CheckView(applicationId, reasonCode);
    if (!loaded.ok) return loaded;
    if (loaded.application.mimeType !== PdfMimeType || !Number.isInteger(page) || page < 1 || page > maxPages) return Refuse(404, 'That page was not found.');
    store.RecordView(applicationId, actorId, reasonCode, page);
    try {
      return { ok: true, status: 200, image: renderer ? await renderer(loaded.application.storagePath, page) : await RenderPage(loaded.application.storagePath, page, pdftoppmPath) };
    } catch (error) {
      return Refuse(422, 'That page could not be drawn.');
    }
  }

  // I check a draft or a finished review. Only a finished one is scored, by the same code that scores AI results.
  function SaveReview(applicationId, actorId, body = {}) {
    const loaded = Load(applicationId);
    if (!loaded.ok) return loaded;
    if (loaded.application.status !== ApplicationStatuses.RECEIVED) return Refuse(409, 'This application has moved on, so its review is locked.');
    const complete = body.complete === true;
    const criteria = Criteria(loaded.application.vacancyId);
    const names = new Map(criteria.map((item) => [String(item.name).trim().toLowerCase(), item.name]));
    const judgements = [];
    for (const item of Array.isArray(body.judgements) ? body.judgements : []) {
      const key = String((item && item.skillName) || '').trim().toLowerCase();
      if (!names.has(key) || !['MET', 'PARTIAL', 'NOT_FOUND'].includes(item.judgement)) return Refuse(400, 'A judgement is not valid for this vacancy.');
      const positive = item.judgement !== 'NOT_FOUND';
      const evidence = positive ? String(item.evidence || '').trim().slice(0, 300) : '';
      const justification = String(item.justification || '').trim().slice(0, 200);
      const page = Number.isInteger(item.page) && item.page >= 1 && item.page <= maxPages ? item.page : null;
      if (complete && positive && (!evidence || !justification)) return Refuse(400, 'Add evidence and a justification for ' + names.get(key) + '.');
      if (judgements.some((saved) => saved.skillName === names.get(key))) return Refuse(400, 'A skill was judged twice.');
      judgements.push({ skillName: names.get(key), judgement: item.judgement, evidence, justification, page });
    }
    let score = null;
    if (complete) {
      if (!store.HasViewed(applicationId, actorId)) return Refuse(409, 'Open the CV before completing its review.');
      if (judgements.length !== criteria.length) return Refuse(400, 'Judge every skill before completing the review.');
      try {
        score = CalculateApplicationScore(criteria, judgements.map((item) => ({ ...item, evidenceQuote: item.evidence })));
      } catch (error) {
        return Refuse(409, error.message);
      }
    }
    store.Save(applicationId, actorId, judgements, score);
    return { ok: true, status: 200, reviewStatus: complete ? 'COMPLETED' : 'IN_PROGRESS' };
  }

  return { GetReview, OpenCv, GetPage, SaveReview };
}

module.exports = { CreateManualReviewService, ViewReasons };
