'use strict';

const { CvFailureCategories, MakeCvExtractionError } = require('./CvExtractionErrors');
const { ExtractPdfPages } = require('./PdfPageExtractor');
const { ExtractDocxText } = require('./DocxExtractor');

const PdfMimeType = 'application/pdf';
const DocxMimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const MinimumUsableCvCharacters = 20;

function CountReadable(text) {
  return String(text || '').replace(/\s/g, '').length;
}

// I turn one stored CV file into text plus a content-free diagnostics record. settings: maxPages,
// minimumPageCharacters (a page with fewer is read by OCR), timeoutMs (wall clock for the whole CV).
// It returns { text, diagnostics } and, when the file was readable but held almost no text, failureCategory EMPTY_TEXT.
// It throws a named CV extraction error for everything else. Errors carry diagnostics, never text.
function CreateCvDocumentProcessor({ settings, ocr, security = null }) {
  const MaximumPages = settings.maxPages;
  const MinimumPageCharacters = settings.minimumPageCharacters;
  const TimeoutMs = settings.timeoutMs;

  async function ProcessPdf(filePath, diagnostics, deadlineAtMs, onStage, onUnits) {
    const { pageCount, pages } = await ExtractPdfPages(filePath, { maxPages: MaximumPages });
    diagnostics.pageCount = pageCount;
    diagnostics.pages = pages.map((page) => ({ page: page.page, method: 'TEXT', characters: CountReadable(page.text), rotation: 0 }));

    const needOcr = pages.filter((page) => CountReadable(page.text) < MinimumPageCharacters);
    if (needOcr.length && onStage) onStage('OCR');
    for (let index = 0; index < needOcr.length; index += 1) {
      const page = needOcr[index];
      if (Date.now() >= deadlineAtMs) throw MakeCvExtractionError(CvFailureCategories.TIME_BUDGET, 'The time allowed for reading this CV ran out.');
      const result = await ocr.OcrPage({ filePath, pageNumber: page.page, deadlineAtMs });
      if (onUnits) onUnits(index + 1, needOcr.length);
      const entry = diagnostics.pages[page.page - 1];
      entry.method = 'OCR';
      entry.rotation = result.rotation;
      // I keep whichever reading found more text, so a sparse text layer is never thrown away for a worse scan.
      if (CountReadable(result.text) > CountReadable(page.text)) page.text = result.text;
      entry.characters = CountReadable(page.text);
      diagnostics.ocrPages += 1;
    }
    diagnostics.pageTexts = pages.map((page) => page.text);
    return pages.map((page) => page.text).join('\n');
  }

  async function ProcessDocx(filePath, diagnostics) {
    const { text, archive } = await ExtractDocxText(filePath);
    diagnostics.pageCount = null;
    diagnostics.pages = [{ page: 1, method: 'DOCX', characters: CountReadable(text), rotation: 0 }];
    diagnostics.warnings.push(...archive.warnings);
    return text;
  }

  async function ProcessCvDocument({ filePath, mimeType, onStage = null, onUnits = null }) {
    const started = Date.now();
    const diagnostics = { fileType: mimeType === DocxMimeType ? 'DOCX' : 'PDF', pageCount: null, pages: [], totalCharacters: 0, ocrPages: 0, warnings: [], durationMs: 0 };
    const Stage = (key) => { if (typeof onStage === 'function') onStage(key); };
    try {
      Stage('FILE_SECURITY');
      const fileFindings = security ? await security.CheckFile(filePath) : [];
      // A flagged or unscannable file is never opened by a parser.
      if (fileFindings.length) return { text: null, diagnostics, securityFindings: fileFindings };
      Stage('EXTRACTING_TEXT');
      let text;
      if (mimeType === PdfMimeType) text = await ProcessPdf(filePath, diagnostics, started + TimeoutMs, Stage, onUnits);
      else if (mimeType === DocxMimeType) text = await ProcessDocx(filePath, diagnostics);
      else throw MakeCvExtractionError(CvFailureCategories.CORRUPT_FILE, 'Unsupported CV type.');
      text = String(text || '').replaceAll('\u0000', '');
      diagnostics.totalCharacters = CountReadable(text);
      const pageTexts = diagnostics.pageTexts || [];
      delete diagnostics.pageTexts; // Diagnostics must never carry CV text.
      Stage('CONTENT_SECURITY');
      const securityFindings = security ? await security.CheckContent({
        filePath, isDocx: mimeType === DocxMimeType, text, pageTexts, warnings: diagnostics.warnings, deadlineAtMs: started + TimeoutMs,
        pagesToCheck: diagnostics.pages.filter((page) => page.method === 'TEXT').map((page) => page.page),
      }) : [];
      diagnostics.durationMs = Date.now() - started;
      if (diagnostics.totalCharacters < MinimumUsableCvCharacters) {
        return { text, diagnostics, failureCategory: CvFailureCategories.EMPTY_TEXT, failureDetails: { ocrPages: diagnostics.ocrPages }, securityFindings };
      }
      return { text, diagnostics, securityFindings };
    } catch (error) {
      diagnostics.durationMs = Date.now() - started;
      const wrapped = error && error.cvCategory ? error : (error && error.code === 'ENOENT'
        ? MakeCvExtractionError(CvFailureCategories.FILE_MISSING, 'The CV file is missing.')
        : MakeCvExtractionError(CvFailureCategories.INTERNAL_ERROR, (error && error.message) || 'Unknown error.'));
      wrapped.cvDiagnostics = diagnostics;
      throw wrapped;
    }
  }

  return { ProcessCvDocument };
}

module.exports = { CreateCvDocumentProcessor, MinimumUsableCvCharacters, PdfMimeType, DocxMimeType };
