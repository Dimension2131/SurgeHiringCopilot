'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { CvFailureCategories, MakeCvExtractionError } = require('./CvExtractionErrors');
const { RenderPdfPage, RotateCanvasClockwise, CheckRendererAvailable } = require('./PdfPageRenderer');

// I am a drop-in replacement for OcrRunner.js (same GetStatus and OcrPage) that needs no installed program:
// pages are drawn by pdfjs-dist + @napi-rs/canvas and read by tesseract.js (WebAssembly) with the English data
// from the @tesseract.js-data/eng package. Nothing here ever logs or stores page text.

// Only one page is read at a time in this process. OCR is CPU and memory heavy.
let ExclusiveChain = Promise.resolve();
function RunExclusive(work) {
  const run = ExclusiveChain.then(work, work);
  ExclusiveChain = run.catch(() => { });
  return run;
}

// A page whose reading is at least this confident (0 to 100) is accepted without trying other rotations.
const DefaultGoodConfidence = 70;
// A rotated reading must beat the upright one by this many points before I prefer it.
const RotationMinimumGain = 10;
// Fewer readable characters than this means a blank page: there is nothing to turn upright.
const BlankPageCharacters = 5;
// Tried in this order when the upright reading is poor. The number is how far the picture is turned clockwise.
const RotationsToTry = [90, 270, 180];

function ReadableCharacters(text) {
  return String(text || '').replace(/\s/g, '').length;
}

function GetBundledData() {
  try {
    const bundled = require('@tesseract.js-data/eng');
    return { langPath: bundled.langPath, gzip: bundled.gzip !== false };
  } catch (error) {
    return null;
  }
}

// settings: language (such as eng), languagePath (a folder of .traineddata or .traineddata.gz files; blank uses the
// bundled English data), commandTimeoutMs, pageLongestSidePixels, goodConfidence, idleStopMs (stop the engine after
// this many idle milliseconds to free memory; 0 keeps it running until Close).
function CreateNpmOcrRunner(settings = {}) {
  const language = settings.language || 'eng';
  const commandTimeoutMs = settings.commandTimeoutMs || 120000;
  const longestSide = settings.pageLongestSidePixels || 2400;
  const goodConfidence = Number.isFinite(settings.goodConfidence) ? settings.goodConfidence : DefaultGoodConfidence;
  const idleStopMs = Number.isFinite(settings.idleStopMs) ? settings.idleStopMs : 30000;
  const bundled = GetBundledData();
  const dataFolder = settings.languagePath || (bundled && bundled.langPath) || '';
  let worker = null;
  let workerStarting = null;
  let idleTimer = null;

  // I find which language files exist in the data folder. A folder must hold one kind (.gz or plain), not a mix.
  function ReadLanguageData() {
    const wanted = language.split('+').filter(Boolean);
    const installed = [];
    let gzipCount = 0;
    let plainCount = 0;
    for (const name of wanted) {
      if (!dataFolder) continue;
      if (fs.existsSync(path.join(dataFolder, name + '.traineddata.gz'))) { installed.push(name); gzipCount += 1; }
      else if (fs.existsSync(path.join(dataFolder, name + '.traineddata'))) { installed.push(name); plainCount += 1; }
    }
    return { wanted, installed, gzip: gzipCount >= plainCount, isMixed: gzipCount > 0 && plainCount > 0 };
  }

  // I report whether OCR can run and say exactly what is missing. The field names match the native runner's, so the
  // start-up message and the OCR_UNAVAILABLE handling work unchanged: hasPdftoppm means "the page drawer loaded" and
  // hasTesseract means "the OCR engine loaded".
  async function GetStatus() {
    const status = {
      engine: 'npm', language, hasPdftoppm: CheckRendererAvailable().ok, hasTesseract: true, installedLanguages: [], missingLanguages: [],
      hasOrientationData: true, ready: false,
    };
    try { require.resolve('tesseract.js'); } catch (error) { status.hasTesseract = false; }
    const data = ReadLanguageData();
    status.installedLanguages = data.installed;
    status.missingLanguages = data.wanted.filter((name) => !data.installed.includes(name));
    if (data.isMixed) status.missingLanguages = data.wanted.filter((name) => !fs.existsSync(path.join(dataFolder, name + (data.gzip ? '.traineddata.gz' : '.traineddata'))));
    status.ready = status.hasPdftoppm && status.hasTesseract && status.missingLanguages.length === 0;
    return status;
  }

  async function RequireReady() {
    const status = await GetStatus();
    if (!status.hasPdftoppm || !status.hasTesseract) {
      throw MakeCvExtractionError(CvFailureCategories.OCR_UNAVAILABLE, 'OCR tools are not available.', { hasPdftoppm: status.hasPdftoppm, hasTesseract: status.hasTesseract });
    }
    if (status.missingLanguages.length) {
      throw MakeCvExtractionError(CvFailureCategories.OCR_LANGUAGE_MISSING, 'Tesseract language data is missing.', { missingLanguages: status.missingLanguages });
    }
  }

  function RemainingMs(deadlineAtMs) {
    if (!deadlineAtMs) return commandTimeoutMs;
    const remaining = deadlineAtMs - Date.now();
    if (remaining < 1500) throw MakeCvExtractionError(CvFailureCategories.TIME_BUDGET, 'The time allowed for reading this CV ran out.');
    return Math.min(commandTimeoutMs, remaining);
  }

  function ClearIdleTimer() {
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  }

  function ArmIdleTimer() {
    ClearIdleTimer();
    if (!idleStopMs || idleStopMs <= 0) return;
    idleTimer = setTimeout(() => { idleTimer = null; StopWorker().catch(() => { }); }, idleStopMs);
    if (typeof idleTimer.unref === 'function') idleTimer.unref();
  }

  async function StopWorker() {
    const current = worker;
    worker = null;
    workerStarting = null;
    if (current) await current.terminate().catch(() => { });
  }

  // I start the OCR engine once and keep it for the next page, because starting it takes a few seconds.
  async function GetWorker() {
    if (worker) return worker;
    if (!workerStarting) {
      const data = ReadLanguageData();
      workerStarting = (async () => {
        const { createWorker } = require('tesseract.js');
        const created = await createWorker(language, 1, { langPath: dataFolder, gzip: data.gzip, cacheMethod: 'none', logger: () => { } });
        worker = created;
        return created;
      })().catch((error) => {
        workerStarting = null;
        throw MakeCvExtractionError(CvFailureCategories.OCR_UNAVAILABLE, 'The OCR engine could not start.', { detail: String(error && error.message || error).slice(0, 120) });
      });
    }
    return workerStarting;
  }

  // I read one picture, giving up when the time runs out. A stuck engine cannot be cancelled, so it is stopped.
  async function Recognise(png, deadlineAtMs) {
    const timeoutMs = RemainingMs(deadlineAtMs);
    const engine = await GetWorker();
    let timer;
    const timeout = new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        StopWorker().catch(() => { });
        const isBudget = deadlineAtMs && deadlineAtMs - Date.now() < 1500;
        reject(MakeCvExtractionError(isBudget ? CvFailureCategories.TIME_BUDGET : CvFailureCategories.OCR_TIMEOUT, 'OCR timed out.'));
      }, timeoutMs);
    });
    try {
      const result = await Promise.race([engine.recognize(png), timeout]);
      const data = result && result.data ? result.data : {};
      return { text: String(data.text || '').replaceAll('\u0000', ''), confidence: Number.isFinite(data.confidence) ? data.confidence : 0 };
    } catch (error) {
      if (error && error.cvCategory) throw error;
      await StopWorker();
      throw MakeCvExtractionError(CvFailureCategories.OCR_FAILED, 'OCR failed on this page.');
    } finally {
      clearTimeout(timer);
    }
  }

  // I read one page: draw it, read it upright, and when that reading is poor try turning it. rotation is how many
  // degrees clockwise the page had to be turned to read upright (the same meaning as the native runner).
  async function OcrPage({ filePath, pageNumber, deadlineAtMs }) {
    await RequireReady();
    return RunExclusive(async () => {
      ClearIdleTimer();
      try {
        RemainingMs(deadlineAtMs);
        const page = await RenderPdfPage({ filePath, pageNumber, longestSidePixels: longestSide });
        let best = Object.assign(await Recognise(page.png, deadlineAtMs), { rotation: 0 });
        if (ReadableCharacters(best.text) < BlankPageCharacters || best.confidence >= goodConfidence) return { text: best.text, rotation: 0 };
        const upright = best;
        for (const degrees of RotationsToTry) {
          const turned = RotateCanvasClockwise(page.canvas, degrees);
          const reading = await Recognise(await turned.encode('png'), deadlineAtMs);
          if (reading.confidence > best.confidence) best = Object.assign(reading, { rotation: degrees });
          if (best.confidence >= goodConfidence) break;
        }
        // I only turn the page when the gain is clear; otherwise a merely poor scan stays as it was read.
        if (best.rotation !== 0 && best.confidence - upright.confidence < RotationMinimumGain) best = upright;
        return { text: best.text, rotation: best.rotation };
      } finally {
        ArmIdleTimer();
      }
    });
  }

  // I stop the OCR engine and free its memory. The server calls this when it shuts down.
  async function Close() {
    ClearIdleTimer();
    await StopWorker();
  }

  return { GetStatus, OcrPage, Close, language };
}

module.exports = { CreateNpmOcrRunner };
