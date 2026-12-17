'use strict';

const { ScanCvText, Finding } = require('./CvTextHeuristics');
const { InspectPdf, InspectDocx } = require('./HiddenTextDetector');
const { CreateMalwareScanner } = require('./MalwareScanner');

// I combine the checks. CheckFile runs BEFORE any parser opens the file; CheckContent runs after extraction.
function CreateCvSecurityScanner({ ocr = null, malware = CreateMalwareScanner() } = {}) {
  async function CheckFile(filePath) {
    const result = await malware.Scan(filePath);
    // A scanner that was switched on but cannot run fails closed: a person decides.
    if (result === 'INFECTED') return [Finding('MALWARE', 'REVIEW', 'The virus scanner flagged this file. Do not open it.')];
    if (result === 'UNAVAILABLE') return [Finding('MALWARE_SCAN_FAILED', 'REVIEW', 'The virus scan could not run, so the file was not opened.')];
    return [];
  }

  async function CheckContent({ filePath, isDocx, text, pagesToCheck, pageTexts, warnings, deadlineAtMs }) {
    const findings = ScanCvText(text);
    try {
      findings.push(...(isDocx ? await InspectDocx({ filePath }) : await InspectPdf({ filePath, pagesToCheck, pageTexts, ocr, deadlineAtMs })));
    } catch (error) {
      findings.push(Finding('SECURITY_CHECK_FAILED', 'REVIEW', 'The hidden-content check could not be completed.'));
    }
    if (warnings.includes('MACROS_PRESENT_NOT_RUN')) findings.push(Finding('MACROS', 'REVIEW', 'The Word file contains macros. They were not run.'));
    if (warnings.includes('EMBEDDED_OBJECTS_IGNORED')) findings.push(Finding('EMBEDDED_OBJECTS', 'INFO', 'The Word file contains embedded objects. They were not opened.'));
    return findings;
  }

  return { CheckFile, CheckContent };
}

module.exports = { CreateCvSecurityScanner };
