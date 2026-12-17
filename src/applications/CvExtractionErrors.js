'use strict';

// Every way reading a CV can fail has one named category and one plain sentence for HR. The sentences name the
// real cause (a password, a missing OCR language, a page limit) so HR is never shown a generic message.
// retryable = true means "might work if tried again later"; the rest need a person, a different file or a
// configuration change, so repeating them only wastes time.
const CvFailureCategories = Object.freeze({
  EMPTY_TEXT: 'EMPTY_TEXT',
  ENCRYPTED: 'ENCRYPTED',
  CORRUPT_FILE: 'CORRUPT_FILE',
  FILE_MISSING: 'FILE_MISSING',
  PAGE_LIMIT: 'PAGE_LIMIT',
  DOCX_UNSAFE: 'DOCX_UNSAFE',
  OCR_UNAVAILABLE: 'OCR_UNAVAILABLE',
  OCR_LANGUAGE_MISSING: 'OCR_LANGUAGE_MISSING',
  OCR_FAILED: 'OCR_FAILED',
  OCR_TIMEOUT: 'OCR_TIMEOUT',
  TIME_BUDGET: 'TIME_BUDGET',
  CV_EXPIRED: 'CV_EXPIRED',
  SECURITY_REVIEW: 'SECURITY_REVIEW',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
});

const RetryableFailureCategories = new Set([CvFailureCategories.OCR_FAILED, CvFailureCategories.OCR_TIMEOUT, CvFailureCategories.TIME_BUDGET]);

// I describe a failure for HR. details can carry pageCount, maxPages, ocrPages, detail and missingLanguages.
function DescribeCvFailureForHr(category, details = {}) {
  switch (category) {
    case CvFailureCategories.EMPTY_TEXT:
      return details.ocrPages > 0
        ? 'No readable text was found in this CV, even after scanning it with OCR. A person needs to read it.'
        : 'This CV contains almost no text. A person needs to read it.';
    case CvFailureCategories.ENCRYPTED:
      return 'This PDF is password-protected, so it could not be read. Ask the candidate for an unprotected copy.';
    case CvFailureCategories.CORRUPT_FILE:
      return 'This file is damaged or is not a valid CV document, so it could not be read. A person needs to look at it.';
    case CvFailureCategories.FILE_MISSING:
      return 'The stored CV file could not be found on the server. Ask the candidate to apply again or restore it from backup.';
    case CvFailureCategories.PAGE_LIMIT:
      return 'This CV has ' + details.pageCount + ' pages, which is more than the limit of ' + details.maxPages + '. A person needs to read it.';
    case CvFailureCategories.DOCX_UNSAFE:
      return 'This Word file was rejected as unsafe (' + (details.detail || 'unusual structure') + '). A person needs to decide what to do with it.';
    case CvFailureCategories.OCR_UNAVAILABLE:
      return 'This CV needs OCR (it is a scan) but the OCR tools (pdftoppm or Tesseract) are not available on the server.';
    case CvFailureCategories.OCR_LANGUAGE_MISSING:
      return 'This CV needs OCR but the Tesseract language data is missing on the server: ' + (details.missingLanguages || []).join(', ') +
        '. Install it or change TESSERACT_LANG.';
    case CvFailureCategories.OCR_FAILED:
      return 'Scanning this CV with OCR failed. A person needs to read it.';
    case CvFailureCategories.OCR_TIMEOUT:
    case CvFailureCategories.TIME_BUDGET:
      return 'Reading this scanned CV took longer than the time allowed. A person needs to read it.';
    case CvFailureCategories.CV_EXPIRED:
      return 'The CV is no longer available because its retention period has ended.';
    case CvFailureCategories.SECURITY_REVIEW:
      return ('Held for a person to check (not rejected). ' + (details.reasons || []).join(' ')).slice(0, 300);
    default:
      return 'This CV could not be read because of an internal error. A person needs to read it.';
  }
}

// I build the error every extractor throws. It carries a category and never any CV text.
function MakeCvExtractionError(category, message, details = {}) {
  const error = new Error(message);
  error.cvCategory = category;
  error.retryable = RetryableFailureCategories.has(category);
  error.cvDetails = details;
  return error;
}

module.exports = { CvFailureCategories, RetryableFailureCategories, DescribeCvFailureForHr, MakeCvExtractionError };
