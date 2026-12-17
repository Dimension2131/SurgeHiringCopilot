'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { CvFailureCategories, MakeCvExtractionError } = require('./CvExtractionErrors');

// Only one OCR job runs at a time in this process, however many callers there are. OCR is CPU and memory heavy.
let ExclusiveChain = Promise.resolve();
function RunExclusive(work) {
  const run = ExclusiveChain.then(work, work);
  ExclusiveChain = run.catch(() => { });
  return run;
}

// I run one external tool with no shell, a time limit and an output limit.
function RunTool(file, args, { timeoutMs, maxBuffer = 8 * 1024 * 1024 }) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: Math.max(1000, timeoutMs), maxBuffer, encoding: 'utf8', windowsHide: true }, (error, stdout, stderr) => {
      if (error) { error.stdout = stdout; error.stderr = stderr; reject(error); return; }
      resolve({ stdout, stderr });
    });
  });
}

function ClassifyToolError(error, toolName) {
  if (error && error.code === 'ENOENT') return MakeCvExtractionError(CvFailureCategories.OCR_UNAVAILABLE, toolName + ' is not installed or not on the path.', { tool: toolName });
  if (error && (error.killed || error.signal === 'SIGTERM' || error.code === 'ETIMEDOUT')) return MakeCvExtractionError(CvFailureCategories.OCR_TIMEOUT, toolName + ' timed out.', { tool: toolName });
  return MakeCvExtractionError(CvFailureCategories.OCR_FAILED, toolName + ' failed (exit ' + (error && error.code) + ').', { tool: toolName });
}

// ---- PGM images: pdftoppm writes a plain grayscale file that I can rotate without any image library. ----
function ReadPgm(buffer) {
  let position = 0;
  function Token() {
    while (position < buffer.length) {
      const char = buffer[position];
      if (char === 0x23) { while (position < buffer.length && buffer[position] !== 0x0a) position += 1; continue; }
      if (char === 0x20 || char === 0x0a || char === 0x0d || char === 0x09) { position += 1; continue; }
      break;
    }
    const start = position;
    while (position < buffer.length && ![0x20, 0x0a, 0x0d, 0x09].includes(buffer[position])) position += 1;
    return buffer.toString('ascii', start, position);
  }
  if (Token() !== 'P5') throw MakeCvExtractionError(CvFailureCategories.OCR_FAILED, 'The rendered page was not a grayscale image.');
  const width = Number(Token());
  const height = Number(Token());
  const maxValue = Number(Token());
  position += 1;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || maxValue !== 255 || buffer.length - position < width * height) {
    throw MakeCvExtractionError(CvFailureCategories.OCR_FAILED, 'The rendered page image is not valid.');
  }
  return { width, height, pixels: buffer.subarray(position, position + width * height) };
}

function WritePgm(image) {
  return Buffer.concat([Buffer.from('P5\n' + image.width + ' ' + image.height + '\n255\n', 'ascii'), Buffer.from(image.pixels)]);
}

// I turn an image clockwise by 90, 180 or 270 degrees.
function RotateImageClockwise(image, degrees) {
  const { width, height, pixels } = image;
  if (degrees === 0) return image;
  if (![90, 180, 270].includes(degrees)) throw new Error('Rotation must be 0, 90, 180 or 270 degrees.');
  const out = Buffer.alloc(width * height);
  if (degrees === 180) {
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) out[(height - 1 - y) * width + (width - 1 - x)] = pixels[y * width + x];
    return { width, height, pixels: out };
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (degrees === 90) out[x * height + (height - 1 - y)] = pixels[y * width + x];
      else out[(width - 1 - x) * height + y] = pixels[y * width + x];
    }
  }
  return { width: height, height: width, pixels: out };
}

// I read Tesseract's orientation answer. It says how many degrees clockwise the image must be turned to read upright.
function ParseOrientation(output) {
  const rotate = /Rotate:\s*(\d+)/.exec(output || '');
  const confidence = /Orientation confidence:\s*([\d.]+)/.exec(output || '');
  if (!rotate) return null;
  return { rotate: Number(rotate[1]), confidence: confidence ? Number(confidence[1]) : 0 };
}

// I create the OCR runner. Settings: pdftoppmPath, tesseractPath, language (such as eng+sin), commandTimeoutMs,
// pageLongestSidePixels, orientationMinConfidence. Nothing here ever logs or stores page text.
function CreateOcrRunner(settings = {}) {
  const pdftoppm = settings.pdftoppmPath || 'pdftoppm';
  const tesseract = settings.tesseractPath || 'tesseract';
  const language = settings.language || 'eng';
  const commandTimeoutMs = settings.commandTimeoutMs || 120000;
  const longestSide = settings.pageLongestSidePixels || 2400;
  const minimumConfidence = Number.isFinite(settings.orientationMinConfidence) ? settings.orientationMinConfidence : 3;
  const statusCacheMs = Number.isFinite(settings.statusCacheMs) ? settings.statusCacheMs : 60000;
  let cachedStatus = null;
  let cachedAt = 0;

  // I report whether OCR can run, and say exactly what is missing. The result is cached briefly.
  async function GetStatus({ force = false } = {}) {
    if (!force && cachedStatus && Date.now() - cachedAt < statusCacheMs) return cachedStatus;
    const status = { language, hasPdftoppm: true, hasTesseract: true, installedLanguages: [], missingLanguages: [], hasOrientationData: false, ready: false };
    try {
      await RunTool(pdftoppm, ['-v'], { timeoutMs: 15000 });
    } catch (error) {
      if (error && error.code === 'ENOENT') status.hasPdftoppm = false;
    }
    try {
      const result = await RunTool(tesseract, ['--list-langs'], { timeoutMs: 15000 });
      status.installedLanguages = (result.stdout + '\n' + result.stderr).split(/\r?\n/).map((line) => line.trim())
        .filter((line) => line && !/^List of available languages/i.test(line));
    } catch (error) {
      if (error && error.code === 'ENOENT') status.hasTesseract = false;
      else status.hasTesseract = false;
    }
    const wanted = language.split('+').filter(Boolean);
    status.missingLanguages = status.hasTesseract ? wanted.filter((name) => !status.installedLanguages.includes(name)) : wanted;
    status.hasOrientationData = status.installedLanguages.includes('osd');
    status.ready = status.hasPdftoppm && status.hasTesseract && status.missingLanguages.length === 0;
    cachedStatus = status;
    cachedAt = Date.now();
    return status;
  }

  // I throw the named failure that explains why OCR cannot run, or return the status when it can.
  async function RequireReady() {
    const status = await GetStatus();
    if (!status.hasPdftoppm || !status.hasTesseract) {
      throw MakeCvExtractionError(CvFailureCategories.OCR_UNAVAILABLE, 'OCR tools are not available.', { hasPdftoppm: status.hasPdftoppm, hasTesseract: status.hasTesseract });
    }
    if (status.missingLanguages.length) {
      throw MakeCvExtractionError(CvFailureCategories.OCR_LANGUAGE_MISSING, 'Tesseract language data is missing.', { missingLanguages: status.missingLanguages });
    }
    return status;
  }

  function RemainingMs(deadlineAtMs) {
    if (!deadlineAtMs) return commandTimeoutMs;
    const remaining = deadlineAtMs - Date.now();
    if (remaining < 1500) throw MakeCvExtractionError(CvFailureCategories.TIME_BUDGET, 'The time allowed for reading this CV ran out.');
    return Math.min(commandTimeoutMs, remaining);
  }

  // I read one page: render it, turn it upright if Tesseract is confident it is rotated, then OCR it.
  async function OcrPage({ filePath, pageNumber, deadlineAtMs }) {
    const status = await RequireReady();
    return RunExclusive(async () => {
      const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'surge-cv-ocr-'));
      try {
        const base = path.join(directory, 'page');
        try {
          await RunTool(pdftoppm, ['-f', String(pageNumber), '-l', String(pageNumber), '-singlefile', '-gray', '-scale-to', String(longestSide), filePath, base], { timeoutMs: RemainingMs(deadlineAtMs) });
        } catch (error) {
          throw error.cvCategory ? error : ClassifyToolError(error, 'pdftoppm');
        }
        const imagePath = base + '.pgm';
        let rotation = 0;
        if (status.hasOrientationData) {
          try {
            const osd = await RunTool(tesseract, [imagePath, 'stdout', '--psm', '0', '-l', 'osd'], { timeoutMs: RemainingMs(deadlineAtMs) });
            const orientation = ParseOrientation(osd.stdout + '\n' + osd.stderr);
            if (orientation && orientation.rotate !== 0 && orientation.confidence >= minimumConfidence) rotation = orientation.rotate;
          } catch (error) {
            // Too little text for orientation detection is normal and not a failure. Running out of time still is.
            if (error && error.cvCategory === CvFailureCategories.TIME_BUDGET) throw error;
          }
        }
        let ocrInput = imagePath;
        if (rotation !== 0) {
          const upright = RotateImageClockwise(ReadPgm(await fs.readFile(imagePath)), rotation);
          ocrInput = base + '-upright.pgm';
          await fs.writeFile(ocrInput, WritePgm(upright));
        }
        let result;
        try {
          result = await RunTool(tesseract, [ocrInput, 'stdout', '-l', language], { timeoutMs: RemainingMs(deadlineAtMs), maxBuffer: 16 * 1024 * 1024 });
        } catch (error) {
          throw error.cvCategory ? error : ClassifyToolError(error, 'tesseract');
        }
        return { text: String(result.stdout || '').replaceAll('\u0000', ''), rotation };
      } finally {
        await fs.rm(directory, { recursive: true, force: true }).catch(() => { });
      }
    });
  }

  return { GetStatus, OcrPage, language };
}

module.exports = { CreateOcrRunner, ReadPgm, WritePgm, RotateImageClockwise, ParseOrientation };
