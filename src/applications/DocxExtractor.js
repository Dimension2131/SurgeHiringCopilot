'use strict';

const fs = require('node:fs/promises');
const zlib = require('node:zlib');
const { CvFailureCategories, MakeCvExtractionError } = require('./CvExtractionErrors');

// A .docx is a ZIP file, and a ZIP file can lie about its own size. These limits are checked BEFORE mammoth
// sees the file. I read the ZIP's own directory myself (no library), then inflate every entry with a hard output
// cap and compare the real size with the size the file claims, so a "zip bomb" is stopped at the limit instead of
// filling memory. Nothing is ever written to disk, no relationship (link) is followed and no macro is run.
const DocxLimits = Object.freeze({
  maxEntries: 500,
  maxEntryBytes: 25 * 1024 * 1024,
  maxTotalBytes: 60 * 1024 * 1024,
  maxRatio: 100,
  ratioCheckFloorBytes: 1024 * 1024,
});

const EndOfDirectorySignature = 0x06054b50;
const CentralEntrySignature = 0x02014b50;
const LocalEntrySignature = 0x04034b50;

function Unsafe(detail) {
  return MakeCvExtractionError(CvFailureCategories.DOCX_UNSAFE, 'Unsafe DOCX: ' + detail, { detail });
}

function Corrupt(message) {
  return MakeCvExtractionError(CvFailureCategories.CORRUPT_FILE, 'Invalid DOCX: ' + message);
}

// I read the ZIP directory from the end of the file, as every ZIP reader does.
function ReadEntries(buffer) {
  if (buffer.length < 22) throw Corrupt('the file is too small.');
  const searchStart = Math.max(0, buffer.length - 65557);
  let endOffset = -1;
  for (let index = buffer.length - 22; index >= searchStart; index -= 1) {
    if (buffer.readUInt32LE(index) === EndOfDirectorySignature) { endOffset = index; break; }
  }
  if (endOffset < 0) throw Corrupt('the ZIP directory is missing.');
  const entryCount = buffer.readUInt16LE(endOffset + 10);
  const directoryOffset = buffer.readUInt32LE(endOffset + 16);
  if (entryCount === 0xFFFF || directoryOffset === 0xFFFFFFFF) throw Unsafe('ZIP64 archives are not accepted');
  if (entryCount > DocxLimits.maxEntries) throw Unsafe('it contains ' + entryCount + ' parts, more than the limit of ' + DocxLimits.maxEntries);

  const entries = [];
  let offset = directoryOffset;
  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== CentralEntrySignature) throw Corrupt('the ZIP directory is damaged.');
    const flags = buffer.readUInt16LE(offset + 8);
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    if (offset + 46 + nameLength > buffer.length) throw Corrupt('the ZIP directory is damaged.');
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    entries.push({ name, flags, method, compressedSize, uncompressedSize, localOffset });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

// I return the raw compressed bytes of one entry, checking that its local header is where the directory says.
function ReadCompressedBytes(buffer, entry) {
  const at = entry.localOffset;
  if (at + 30 > buffer.length || buffer.readUInt32LE(at) !== LocalEntrySignature) throw Corrupt('a part of the file is damaged.');
  const start = at + 30 + buffer.readUInt16LE(at + 26) + buffer.readUInt16LE(at + 28);
  const end = start + entry.compressedSize;
  if (end > buffer.length) throw Corrupt('a part of the file is cut short.');
  return buffer.subarray(start, end);
}

// I check the whole archive and return notable warnings. verifyContents=false is the cheap header-only check;
// the worker always verifies the real inflated sizes.
function InspectDocxArchive(buffer, { verifyContents = true } = {}) {
  const entries = ReadEntries(buffer);
  const warnings = [];
  const names = new Set(entries.map((entry) => entry.name));
  if (!names.has('[Content_Types].xml') || !names.has('word/document.xml')) throw Corrupt('it is not a Word document.');

  let declaredTotal = 0;
  let compressedTotal = 0;
  for (const entry of entries) {
    if (/(^|[\\/])\.\.([\\/]|$)/.test(entry.name) || entry.name.startsWith('/') || entry.name.includes('\0')) throw Unsafe('a part has an unsafe path');
    if (entry.flags & 0x1) throw Unsafe('it is encrypted');
    if (entry.method !== 0 && entry.method !== 8) throw Unsafe('it uses an unsupported compression method');
    if (entry.uncompressedSize > DocxLimits.maxEntryBytes) throw Unsafe('one part is larger than ' + (DocxLimits.maxEntryBytes / 1048576) + ' MB when opened');
    if (entry.uncompressedSize > DocxLimits.ratioCheckFloorBytes && entry.uncompressedSize / Math.max(1, entry.compressedSize) > DocxLimits.maxRatio) throw Unsafe('a part expands abnormally (compression bomb)');
    declaredTotal += entry.uncompressedSize;
    compressedTotal += entry.compressedSize;
    if (declaredTotal > DocxLimits.maxTotalBytes) throw Unsafe('it is larger than ' + (DocxLimits.maxTotalBytes / 1048576) + ' MB when opened');
  }
  if (declaredTotal > DocxLimits.ratioCheckFloorBytes && declaredTotal / Math.max(1, compressedTotal) > DocxLimits.maxRatio) throw Unsafe('the archive expands abnormally (compression bomb)');

  if (verifyContents) {
    let realTotal = 0;
    for (const entry of entries) {
      if (entry.name.endsWith('/')) continue;
      const compressed = ReadCompressedBytes(buffer, entry);
      let inflated;
      try {
        // The cap is the declared size plus one byte: a lying header produces MORE than declared and is caught below.
        inflated = entry.method === 0 ? compressed : zlib.inflateRawSync(compressed, { maxOutputLength: Math.max(1, entry.uncompressedSize + 1) });
      } catch (error) {
        if (error && error.code === 'ERR_BUFFER_TOO_LARGE') throw Unsafe('a part is larger than its header says (compression bomb)');
        throw Corrupt('a part of the file cannot be opened.');
      }
      if (inflated.length !== entry.uncompressedSize) throw Unsafe('a part is a different size than its header says');
      realTotal += inflated.length;
      if (realTotal > DocxLimits.maxTotalBytes) throw Unsafe('it is larger than ' + (DocxLimits.maxTotalBytes / 1048576) + ' MB when opened');
    }
  }

  if (names.has('word/vbaProject.bin')) warnings.push('MACROS_PRESENT_NOT_RUN');
  if ([...names].some((name) => name.startsWith('word/embeddings/'))) warnings.push('EMBEDDED_OBJECTS_IGNORED');
  return { entryCount: entries.length, uncompressedBytes: declaredTotal, warnings };
}

// I return chosen parts as text. The caller must have run InspectDocxArchive first, which enforces every size limit.
function ReadDocxParts(buffer, names) {
  const parts = {};
  for (const entry of ReadEntries(buffer)) {
    if (!names.includes(entry.name)) continue;
    const compressed = ReadCompressedBytes(buffer, entry);
    const data = entry.method === 0 ? compressed : zlib.inflateRawSync(compressed, { maxOutputLength: entry.uncompressedSize + 1 });
    parts[entry.name] = data.toString('utf8');
  }
  return parts;
}

// I extract plain text. mammoth gets the already-verified bytes, never a path, and only raw text is requested
// (images, links and styles are not read).
async function ExtractDocxText(filePath) {
  const buffer = await fs.readFile(filePath);
  const archive = InspectDocxArchive(buffer, { verifyContents: true });
  const mammoth = require('mammoth');
  let result;
  try {
    result = await mammoth.extractRawText({ buffer });
  } catch (error) {
    throw Corrupt('the text could not be read.');
  }
  return { text: String(result.value || '').replaceAll('\u0000', ''), archive };
}

module.exports = { InspectDocxArchive, ExtractDocxText, ReadDocxParts, DocxLimits };
