'use strict';

const fs = require('node:fs/promises');
const { CvFailureCategories, MakeCvExtractionError } = require('./CvExtractionErrors');

// A page whose items are wider than this share of the page is a full-width line (a heading, a one-column paragraph).
const FullWidthShare = 0.6;
const GutterBins = 120;

function Median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

// I join the items of one visual line, left to right, adding a space only where there is a real gap.
function BuildLine(items) {
  const sorted = [...items].sort((a, b) => a.x - b.x);
  let text = '';
  let previousEnd = null;
  for (const item of sorted) {
    const gap = previousEnd === null ? 0 : item.x - previousEnd;
    if (text && gap > Math.max(0.5, item.height * 0.12) && !text.endsWith(' ') && !item.str.startsWith(' ')) text += ' ';
    text += item.str;
    previousEnd = Math.max(previousEnd === null ? -Infinity : previousEnd, item.x + item.width);
  }
  return text.replace(/\s+/g, ' ').trim();
}

// I group items into lines from top to bottom, and return the text of each line.
function BuildLines(items) {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const item of sorted) {
    const tolerance = Math.max(2, item.height * 0.4);
    const line = lines.find((candidate) => Math.abs(candidate.y - item.y) <= tolerance);
    if (line) { line.items.push(item); } else { lines.push({ y: item.y, items: [item] }); }
  }
  return lines.sort((a, b) => b.y - a.y).map((line) => BuildLine(line.items)).filter(Boolean);
}

// I look for an empty vertical strip with real text on both sides. I return its x position, or null for a one-column page.
function FindGutter(items, pageWidth) {
  const narrow = items.filter((item) => item.width <= pageWidth * FullWidthShare);
  if (narrow.length < 8) return null;
  const minX = Math.min(...narrow.map((item) => item.x));
  const maxX = Math.max(...narrow.map((item) => item.x + item.width));
  const span = maxX - minX;
  if (span < pageWidth * 0.4) return null;
  const coverage = new Array(GutterBins).fill(0);
  for (const item of narrow) {
    const from = Math.max(0, Math.floor(((item.x - minX) / span) * GutterBins));
    const to = Math.min(GutterBins - 1, Math.floor(((item.x + item.width - minX) / span) * GutterBins));
    for (let bin = from; bin <= to; bin += 1) coverage[bin] += 1;
  }
  let best = null;
  let runStart = null;
  for (let bin = Math.floor(GutterBins * 0.2); bin <= Math.ceil(GutterBins * 0.8); bin += 1) {
    if (coverage[bin] === 0 && bin < GutterBins) {
      if (runStart === null) runStart = bin;
    } else if (runStart !== null) {
      if (!best || bin - runStart > best.length) best = { start: runStart, length: bin - runStart };
      runStart = null;
    }
  }
  if (!best || best.length < 2) return null;
  const gutterX = minX + ((best.start + best.length / 2) / GutterBins) * span;
  const left = narrow.filter((item) => item.x + item.width / 2 < gutterX);
  const right = narrow.filter((item) => item.x + item.width / 2 >= gutterX);
  if (left.length < narrow.length * 0.2 || right.length < narrow.length * 0.2) return null;
  // Real columns share the same height on the page. A tall block next to an unrelated short one is not a column pair.
  const Range = (list) => [Math.min(...list.map((item) => item.y)), Math.max(...list.map((item) => item.y))];
  const [leftLow, leftHigh] = Range(left);
  const [rightLow, rightHigh] = Range(right);
  const overlap = Math.min(leftHigh, rightHigh) - Math.max(leftLow, rightLow);
  const smaller = Math.min(leftHigh - leftLow, rightHigh - rightLow);
  if (smaller <= 0 || overlap < smaller * 0.5) return null;
  return gutterX;
}

// I put the text items of one page in reading order. A two-column page is read column by column; a heading that
// crosses both columns splits the page into bands that are read from top to bottom.
// items: [{ str, x, y, width, height }] with y counted upwards from the bottom of the page.
function OrderTextItems(rawItems, pageWidth) {
  const items = rawItems.filter((item) => typeof item.str === 'string' && item.str.trim() !== '');
  if (!items.length) return '';
  const width = pageWidth > 0 ? pageWidth : Math.max(...items.map((item) => item.x + item.width));
  const gutter = FindGutter(items, width);
  if (gutter === null) return BuildLines(items).join('\n');

  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const blocks = [];
  for (const item of sorted) {
    const crosses = item.width > width * FullWidthShare || (item.x < gutter - 1 && item.x + item.width > gutter + 1);
    const kind = crosses ? 'FULL' : 'COLUMNS';
    const last = blocks[blocks.length - 1];
    if (last && last.kind === kind) last.items.push(item); else blocks.push({ kind, items: [item] });
  }
  const output = [];
  for (const block of blocks) {
    if (block.kind === 'FULL') { output.push(...BuildLines(block.items)); continue; }
    const left = block.items.filter((item) => item.x + item.width / 2 < gutter);
    const right = block.items.filter((item) => item.x + item.width / 2 >= gutter);
    output.push(...BuildLines(left), ...BuildLines(right));
  }
  return output.join('\n');
}

function ClassifyLoadError(error) {
  const name = error && error.name;
  if (name === 'PasswordException') return MakeCvExtractionError(CvFailureCategories.ENCRYPTED, 'The PDF is password-protected.');
  return MakeCvExtractionError(CvFailureCategories.CORRUPT_FILE, 'The PDF could not be opened (' + (name || 'error') + ').');
}

// I read a PDF page by page. A page that cannot be read comes back empty, so OCR gets a chance at it.
// maxPages is checked before any page is read, so a huge file is refused without doing the work.
async function ExtractPdfPages(filePath, { maxPages }) {
  let fileData;
  try {
    fileData = await fs.readFile(filePath);
  } catch (error) {
    if (error && error.code === 'ENOENT') throw MakeCvExtractionError(CvFailureCategories.FILE_MISSING, 'The CV file is missing.');
    throw error;
  }
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  let loadingTask;
  let document;
  try {
    loadingTask = pdfjs.getDocument({ data: new Uint8Array(fileData), isEvalSupported: false, useSystemFonts: true, verbosity: 0 });
    document = await loadingTask.promise;
  } catch (error) {
    if (loadingTask) await loadingTask.destroy().catch(() => { });
    throw ClassifyLoadError(error);
  }
  try {
    const pageCount = document.numPages;
    if (pageCount > maxPages) throw MakeCvExtractionError(CvFailureCategories.PAGE_LIMIT, 'The PDF has ' + pageCount + ' pages.', { pageCount, maxPages });
    const pages = [];
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      let text = '';
      let readable = true;
      try {
        const page = await document.getPage(pageNumber);
        const viewport = page.getViewport({ scale: 1 });
        const content = await page.getTextContent();
        const items = content.items
          .filter((item) => typeof item.str === 'string' && Array.isArray(item.transform))
          .map((item) => ({ str: item.str, x: item.transform[4], y: item.transform[5], width: Math.abs(item.width || 0), height: Math.abs(item.height || item.transform[3] || 0) }));
        text = OrderTextItems(items, viewport.width).replaceAll('\u0000', '');
        page.cleanup();
      } catch (error) {
        readable = false;
      }
      pages.push({ page: pageNumber, text, readable });
    }
    return { pageCount, pages };
  } finally {
    await loadingTask.destroy().catch(() => { });
  }
}

module.exports = { ExtractPdfPages, OrderTextItems };
