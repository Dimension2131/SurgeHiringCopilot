'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { CvFailureCategories, MakeCvExtractionError } = require('./CvExtractionErrors');


let CanvasModule = null;
function LoadCanvas() {
  if (CanvasModule === null) {
    try { CanvasModule = require('@napi-rs/canvas'); } catch (error) { CanvasModule = false; }
  }
  return CanvasModule || null;
}

function CheckRendererAvailable() {
  return LoadCanvas() ? { ok: true } : { ok: false, reason: '@napi-rs/canvas could not be loaded.' };
}

function ToFactoryFolderUrl(folder) {
  return String(folder).replace(/\\/g, '/').replace(/\/+$/, '') + '/';
}

let FontFolder = null;
function GetStandardFontFolder() {
  if (FontFolder === null) {
    try { FontFolder = ToFactoryFolderUrl(path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts')); } catch (error) { FontFolder = ''; }
  }
  return FontFolder || undefined;
}

function WrapRenderError(error) {
  if (error && error.cvCategory) return error;
  const name = error && error.name;
  const wrapped = MakeCvExtractionError(CvFailureCategories.OCR_FAILED, name === 'PasswordException'
    ? 'The PDF page could not be drawn (password protected).' : 'The PDF page could not be drawn.');
  wrapped.cause = error;
  return wrapped;
}

function RotateCanvasClockwise(canvas, degrees) {
  if (degrees === 0) return canvas;
  if (![90, 180, 270].includes(degrees)) throw new Error('Rotation must be 0, 90, 180 or 270 degrees.');
  const { createCanvas } = LoadCanvas();
  const swap = degrees !== 180;
  const target = createCanvas(swap ? canvas.height : canvas.width, swap ? canvas.width : canvas.height);
  const context = target.getContext('2d');
  context.translate(target.width / 2, target.height / 2);
  context.rotate((degrees * Math.PI) / 180);
  context.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return target;
}

async function RenderPdfPage({ filePath, pageNumber, longestSidePixels = 2400 }) {
  const canvasModule = LoadCanvas();
  if (!canvasModule) throw MakeCvExtractionError(CvFailureCategories.OCR_UNAVAILABLE, 'The page drawing package is not available.');
  let loadingTask;
  try {
    const data = await fs.readFile(filePath);
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    loadingTask = pdfjs.getDocument({
      data: new Uint8Array(data), isEvalSupported: false, useSystemFonts: true, verbosity: 0, standardFontDataUrl: GetStandardFontFolder(),
    });
    const document = await loadingTask.promise;
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > document.numPages) {
      throw MakeCvExtractionError(CvFailureCategories.OCR_FAILED, 'That page does not exist.');
    }
    const page = await document.getPage(pageNumber);
    const natural = page.getViewport({ scale: 1 });
    const scale = Math.max(0.1, longestSidePixels / Math.max(natural.width, natural.height));
    const viewport = page.getViewport({ scale });
    const width = Math.max(1, Math.round(viewport.width));
    const height = Math.max(1, Math.round(viewport.height));
    const canvas = canvasModule.createCanvas(width, height);
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    await page.render({ canvasContext: context, canvas, viewport }).promise;
    return { png: await canvas.encode('png'), width, height, canvas };
  } catch (error) {
    throw WrapRenderError(error);
  } finally {
    if (loadingTask) await loadingTask.destroy().catch(() => { });
  }
}

module.exports = { RenderPdfPage, RotateCanvasClockwise, CheckRendererAvailable, ToFactoryFolderUrl };
