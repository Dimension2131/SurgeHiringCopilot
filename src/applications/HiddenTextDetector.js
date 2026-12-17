'use strict';

// Finds text a program reads but a person cannot see. The evidence validator only proves a quotation is in
// the CV, not that anyone could see it; this closes that gap. Findings never contain CV text.
const fs = require('node:fs/promises');
const { ReadDocxParts } = require('./DocxExtractor');
const { Finding, NormaliseForScan } = require('./CvTextHeuristics');

const HiddenDetail = 'Some text in this CV cannot be seen on the page';
const TinySize = 2;
const NearWhite = 0.95;

function Words(text) {
  // Latin words only: OCR in another script depends on installed language data and would cause false alarms.
  return NormaliseForScan(text).toLowerCase().match(/[a-z0-9]{3,}/g) || [];
}

// A hidden passage is a line of 4+ words of which at least three quarters are nowhere in the picture of the page.
function CountUnseenLines(layerText, seenText) {
  const seen = new Set(Words(seenText));
  return String(layerText || '').split('\n').filter((line) => {
    const words = Words(line);
    return words.length >= 4 && words.filter((word) => !seen.has(word)).length / words.length >= 0.75;
  }).length;
}

function IsNearWhite(value) {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(value || ''));
  return Boolean(match) && match.slice(1).every((part) => parseInt(part, 16) / 255 >= NearWhite);
}

// I walk the drawing commands and collect text drawn white or in an invisible rendering mode.
function CollectStyledHiddenText(operators, OPS) {
  let state = { white: false, mode: 0 };
  const stack = [];
  let hidden = '';
  operators.fnArray.forEach((fn, index) => {
    const args = operators.argsArray[index];
    if (fn === OPS.save) stack.push({ ...state });
    else if (fn === OPS.restore) state = stack.pop() || state;
    else if (fn === OPS.setFillRGBColor) state.white = IsNearWhite(args[0]);
    else if (fn === OPS.setTextRenderingMode) state.mode = args[0];
    else if (fn === OPS.showText && (state.white || state.mode === 3 || state.mode === 7)) {
      hidden += args[0].map((glyph) => (glyph && typeof glyph === 'object' ? glyph.unicode || '' : ' ')).join('') + ' ';
    }
  });
  return hidden;
}

// ocr may be null. pagesToCheck are pages whose text came from the text layer (OCR pages are visible by nature).
async function InspectPdf({ filePath, pagesToCheck, pageTexts, ocr, deadlineAtMs }) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(await fs.readFile(filePath)), isEvalSupported: false, useSystemFonts: true, verbosity: 0 });
  const findings = [];
  let unchecked = 0;
  try {
    const document = await task.promise;
    if (await document.getJSActions()) findings.push(Finding('ACTIVE_CONTENT', 'REVIEW', 'The PDF contains scripts.'));
    if (await document.getAttachments()) findings.push(Finding('EMBEDDED_FILES', 'REVIEW', 'The PDF has files attached inside it.'));
    let links = 0;
    for (const number of pagesToCheck) {
      const page = await document.getPage(number);
      links += (await page.getAnnotations()).filter((item) => item.subtype === 'Link' && item.url).length;
      // Text placed off the page needs no check: pdf.js drops it, so it never reaches the extracted text.
      const items = (await page.getTextContent()).items.filter((item) => item.str && item.str.trim());
      const tiny = items.filter((item) => Math.hypot(item.transform[2], item.transform[3]) < TinySize).map((item) => item.str).join(' ');
      const styled = CollectStyledHiddenText(await page.getOperatorList(), pdfjs.OPS);
      const suspicious = Words(tiny + ' ' + styled);

      let seen = null;
      if (ocr && (!deadlineAtMs || Date.now() < deadlineAtMs)) {
        try { seen = (await ocr.OcrPage({ filePath, pageNumber: number, deadlineAtMs })).text; } catch (error) { seen = null; }
      }
      if (seen !== null) {
        // White text on a dark banner is normal design: it is cleared here because the picture shows it.
        const visible = new Set(Words(seen));
        const missing = suspicious.filter((word) => !visible.has(word)).length;
        if (CountUnseenLines(pageTexts[number - 1], seen) || missing >= 4) {
          findings.push(Finding('HIDDEN_TEXT', 'REVIEW', HiddenDetail + '.', number));
        }
      } else {
        unchecked += 1;
        if (suspicious.length >= 4) findings.push(Finding('HIDDEN_TEXT', 'REVIEW', HiddenDetail + ' (white, tiny or invisible).', number));
      }
    }
    if (links) findings.push(Finding('LINK_ANNOTATIONS', 'INFO', links + ' clickable link(s). None were opened.'));
  } finally {
    await task.destroy().catch(() => { });
  }
  if (unchecked) findings.push(Finding('VISIBILITY_NOT_CHECKED', 'INFO', unchecked + ' page(s) could not be compared with a picture of the page.'));
  return findings;
}

const Attribute = (xml, tag, name) => (new RegExp('<w:' + tag + '\\b[^>]*?w:' + name + '="([^"]*)"').exec(xml) || [])[1];
const IsOn = (xml, tag) => new RegExp('<w:' + tag + '(\\s*/>|\\s+w:val="(1|true|on)"|>)').test(xml);

function IsDark(fill) {
  if (!/^[0-9a-f]{6}$/i.test(fill || '')) return false;
  const [r, g, b] = [0, 2, 4].map((at) => parseInt(fill.slice(at, at + 2), 16));
  return (r + g + b) / 3 < 180;
}

// I read the three properties that hide Word text, from a run's or a style's XML.
function ReadProperties(xml) {
  const result = {};
  if (IsOn(xml, 'vanish')) result.vanish = true;
  const color = Attribute(xml, 'color', 'val');
  if (color) result.white = IsNearWhite('#' + color);
  const size = Attribute(xml, 'sz', 'val');
  if (size) result.tiny = Number(size) <= TinySize * 2; // Word sizes are half points.
  return result;
}

function ReadStyles(xml) {
  const raw = new Map();
  for (const match of String(xml || '').matchAll(/<w:style\b[^>]*w:styleId="([^"]*)"[^>]*>([\s\S]*?)<\/w:style>/g)) {
    raw.set(match[1], { own: ReadProperties(match[2]), parent: Attribute(match[2], 'basedOn', 'val') });
  }
  return function Resolve(id, depth = 0) {
    const style = raw.get(id);
    if (!style || depth > 10) return {};
    return { ...Resolve(style.parent, depth + 1), ...style.own };
  };
}

async function InspectDocx({ filePath }) {
  const parts = ReadDocxParts(await fs.readFile(filePath), ['word/document.xml', 'word/styles.xml', 'word/_rels/document.xml.rels']);
  const Style = ReadStyles(parts['word/styles.xml']);
  const findings = [];
  let cellDark = false;
  let paragraphDark = false;
  let paragraphStyle = {};
  let hiddenWords = 0;
  const tokens = /<w:tcPr>[\s\S]*?<\/w:tcPr>|<\/w:tc>|<w:pPr>[\s\S]*?<\/w:pPr>|<\/w:p>|<w:r[ >][\s\S]*?<\/w:r>/g;
  for (const [token] of String(parts['word/document.xml'] || '').matchAll(tokens)) {
    if (token.startsWith('<w:tcPr')) cellDark = IsDark(Attribute(token, 'shd', 'fill'));
    else if (token === '</w:tc>') cellDark = false;
    else if (token.startsWith('<w:pPr')) { paragraphDark = IsDark(Attribute(token, 'shd', 'fill')); paragraphStyle = Style(Attribute(token, 'pStyle', 'val')); }
    else if (token === '</w:p>') { paragraphDark = false; paragraphStyle = {}; }
    else {
      const text = [...token.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((match) => match[1]).join('');
      if (!text.trim()) continue;
      const properties = { ...paragraphStyle, ...Style(Attribute(token, 'rStyle', 'val')), ...ReadProperties(token) };
      const dark = cellDark || paragraphDark || IsDark(Attribute(token, 'shd', 'fill'));
      if (properties.vanish || properties.tiny || (properties.white && !dark)) hiddenWords += Words(text).length;
    }
  }
  if (hiddenWords >= 4) findings.push(Finding('HIDDEN_TEXT', 'REVIEW', HiddenDetail + ' (hidden, white or tiny formatting).'));
  const links = (String(parts['word/_rels/document.xml.rels'] || '').match(/TargetMode="External"/g) || []).length;
  if (links) findings.push(Finding('EXTERNAL_LINKS', 'INFO', links + ' external link(s). None were followed.'));
  return findings;
}

module.exports = { InspectPdf, InspectDocx, CountUnseenLines };
