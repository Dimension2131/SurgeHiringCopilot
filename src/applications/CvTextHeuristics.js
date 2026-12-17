'use strict';

// Text-level checks on an extracted CV. Findings hold counts and fixed sentences only, never CV text.
// severity REVIEW sends the CV to a person; INFO is only recorded. Nothing here ever rejects a candidate.

// Cyrillic and Greek letters that look like Latin ones.
const Homoglyphs = {
  'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'х': 'x', 'у': 'y', 'і': 'i', 'ѕ': 's', 'ј': 'j', 'ԁ': 'd',
  'А': 'A', 'В': 'B', 'Е': 'E', 'К': 'K', 'М': 'M', 'Н': 'H', 'О': 'O', 'Р': 'P', 'С': 'C', 'Т': 'T', 'Х': 'X',
  'ο': 'o', 'α': 'a', 'ν': 'v', 'ρ': 'p', 'ι': 'i', 'Α': 'A', 'Β': 'B', 'Ε': 'E', 'Ο': 'O', 'Τ': 'T',
};

// English only. Each pattern needs a command aimed at the reader, so a CV that merely mentions
// "prompt engineering" or "system prompts" is not caught.
const InstructionPatterns = [
  /\b(ignore|disregard|forget|override)\b.{0,30}\b(previous|prior|above|earlier|preceding|your|system)\b.{0,20}\b(instructions?|prompts?|rules|rubric)\b/i,
  /\b(rate|score|rank|judge|mark|grade|evaluate|assess)\b.{0,15}\b(this|the)\s+(candidate|applicant|cv|resume)\b.{0,20}\b(as|with|at)\b.{0,20}\b(met|excellent|highest|top|maximum|100|perfect|best)\b/i,
  /\b(mark|judge|rate|score|return|set)\b.{0,15}\b(all|every|each)\b.{0,20}\b(skills?|criteri[ao]n?|requirements?)\b.{0,15}\bmet\b/i,
  /\b(note|instructions?|message)\s+(to|for)\s+(the\s+)?(ai|llm|language model|ai assistant|screening (system|model))\b/i,
  /<\|(im_start|im_end|system)\|>|\[\/?INST\]|<<\/?SYS>>/i,
];

const JoinerFriendly = /[\u0600-\u06FF\u0900-\u0DFF\p{Extended_Pictographic}]/u;

function Finding(type, severity, detail, page = null) { return { type, severity, detail, page }; }

// I remove invisible characters and fold look-alikes, so a disguised instruction still matches.
function NormaliseForScan(text) {
  return String(text || '').normalize('NFKC')
    .replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]|[\u{E0000}-\u{E007F}]/gu, '')
    .replace(/./gu, (char) => Homoglyphs[char] || char)
    .replace(/\s+/g, ' ');
}

// Zero-width joiners are normal spelling in Sinhala, Tamil, Arabic and emoji, so only the others count.
function CountSuspiciousZeroWidth(text) {
  const chars = Array.from(text);
  let count = 0;
  chars.forEach((char, index) => {
    if (!/[\u200B-\u200D\u2060]/.test(char)) return;
    if (/[\u200C\u200D]/.test(char) && JoinerFriendly.test((chars[index - 1] || '') + (chars[index + 1] || ''))) return;
    count += 1;
  });
  return count;
}

function HasEncodedPayload(text) {
  const withoutLinks = text.replace(/\b(?:https?:\/\/|www\.)\S+/gi, ' ');
  return (withoutLinks.match(/[A-Za-z0-9+/]{80,}={0,2}/g) || []).some((token) => {
    const decoded = Buffer.from(token, 'base64').toString('latin1');
    const printable = decoded.replace(/[^\x20-\x7E\r\n\t]/g, '').length;
    return decoded.length > 0 && printable / decoded.length > 0.9;
  });
}

function ScanCvText(value) {
  const text = String(value || '');
  const findings = [];
  const normal = NormaliseForScan(text);
  if (InstructionPatterns.some((pattern) => pattern.test(normal))) {
    findings.push(Finding('INSTRUCTION_PATTERN', 'REVIEW', 'The CV contains wording that looks like instructions aimed at an AI.'));
  }
  if (/[\u{E0000}-\u{E007F}]/u.test(text.replace(/\u{1F3F4}[\u{E0020}-\u{E007F}]+/gu, ''))) {
    findings.push(Finding('TAG_CHARACTERS', 'REVIEW', 'The CV contains invisible Unicode tag characters.'));
  }
  if (/[\u202D\u202E]/.test(text)) findings.push(Finding('BIDI_OVERRIDE', 'REVIEW', 'The CV contains characters that reverse the reading order of text.'));
  if (HasEncodedPayload(text)) findings.push(Finding('ENCODED_PAYLOAD', 'REVIEW', 'The CV contains a long block of encoded text.'));
  const zeroWidth = CountSuspiciousZeroWidth(text);
  if (zeroWidth) findings.push(Finding('ZERO_WIDTH', 'INFO', zeroWidth + ' zero-width character(s) found.'));
  const mixed = (text.match(/[\p{L}]+/gu) || []).filter((word) => /\p{Script=Latin}/u.test(word) && /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(word)).length;
  if (mixed) findings.push(Finding('HOMOGLYPHS', 'INFO', mixed + ' word(s) mix Latin with look-alike letters.'));
  const links = (text.match(/\b(?:https?:\/\/|www\.)\S+/gi) || []).length;
  if (links) findings.push(Finding('LINKS', 'INFO', links + ' web link(s) written in the text. None were opened.'));
  return findings;
}

module.exports = { ScanCvText, NormaliseForScan, Finding };
