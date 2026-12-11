'use strict';

// I escape entity text before building a regular expression, because names come from CV content.
function EscapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// I load the local entity recogniser only when a CV needs processing, so missing NLP support can be sent to manual review safely.
function CreateLocalEntityRecognizer() {
  let nlp;
  try {
    nlp = require('compromise');
  } catch (error) {
    return null;
  }

  return function RecognizeEntities(value) {
    const document = nlp(value);
    const result = {};
    for (const kind of ['people', 'organizations', 'places']) {
      if (typeof document[kind] !== 'function') throw new Error('The local entity recogniser is missing ' + kind + ' detection.');
      const group = document[kind]();
      const values = group.out('array');
      result[kind] = values.map((item) => typeof item === 'string' ? item : item && item.text).filter(Boolean);
    }
    return result;
  };
}

// I replace detected names as complete phrases, rather than deleting individual words that might be skills.
function ReplaceEntities(value, entities, placeholder) {
  let result = value;
  const unique = [...new Set((entities || []).map((item) => String(item || '').trim()).filter((item) => item.length > 1))]
    .sort((left, right) => right.length - left.length);
  for (const entity of unique) {
    const expression = new RegExp('(^|[^\\p{L}\\p{N}])' + EscapeRegExp(entity) + '(?=$|[^\\p{L}\\p{N}])', 'giu');
    result = result.replace(expression, (match, prefix) => prefix + placeholder);
  }
  return result;
}

// I remove labelled personal details, direct identifiers, organisations and education providers before any CV text reaches Gemini.
function RedactCvText(value, entityRecognizer) {
  const source = String(value || '').replaceAll('\u0000', '').trim();
  if (source.length < 20) return { ok: false, reason: 'The CV contains too little readable text for safe assessment.' };

  const recognize = entityRecognizer || CreateLocalEntityRecognizer();
  if (typeof recognize !== 'function') {
    return { ok: false, reason: 'Local name and organisation detection is unavailable; manual review is required.' };
  }

  let redacted = source
    .replace(/^\s*(?:full\s+name|name|date\s+of\s+birth|dob|age|gender|sex|marital\s+status|religion|ethnicity|nationality|address|district|nic|national\s+id(?:entity)?\s*(?:number|no)?|passport\s*(?:number|no)?|email|e-mail|phone|mobile)\s*[:\-].*$/gim, '[PERSONAL DETAIL REDACTED]')
    .replace(/^\s*(?:employer|company|organisation|organization|institution|school|university|college)\s*[:\-].*$/gim, '[ORGANISATION REDACTED]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[EMAIL REDACTED]')
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, '[URL REDACTED]')
    .replace(/\b\d{9}[vVxX]\b|\b\d{12}\b/g, '[IDENTIFIER REDACTED]')
    .replace(/\b(?:\+?\d{1,3}[ .()-]?)?(?:\d[ .()-]?){9,12}\b/g, '[PHONE REDACTED]');

  try {
    const firstPass = recognize(redacted);
    if (!firstPass || !Array.isArray(firstPass.people) || !Array.isArray(firstPass.organizations) || !Array.isArray(firstPass.places)) {
      return { ok: false, reason: 'Local name and organisation detection returned an incomplete result; manual review is required.' };
    }
    redacted = ReplaceEntities(redacted, firstPass.people, '[PERSON REDACTED]');
    redacted = ReplaceEntities(redacted, firstPass.organizations, '[ORGANISATION REDACTED]');
    redacted = ReplaceEntities(redacted, firstPass.places, '[LOCATION REDACTED]');

    // I also remove common organisation and education-name forms in case a local NER model misses their entity boundary.
    redacted = redacted
      .replace(/\b(?:[\p{Lu}][\p{L}\p{N}&.'’-]*\s+){0,5}(?:Ltd\.?|Limited|PLC|Inc\.?|Incorporated|LLC|LLP|Pvt\.?\s+Ltd\.?|Corporation|Corp\.?|Holdings|Group|Technologies|Solutions|Services|Systems|Bank|Hospital|Foundation|Agency)\b/gu, '[ORGANISATION REDACTED]')
      .replace(/\b(?:University|College|School|Institute|Academy|Polytechnic)\s+(?:of\s+)?[\p{Lu}][\p{L}\p{M}&.'’-]*(?:\s+[\p{Lu}][\p{L}\p{M}&.'’-]*){0,5}\b/gu, '[EDUCATION PROVIDER REDACTED]')
      .replace(/\b[\p{Lu}][\p{L}\p{M}&.'’-]*(?:\s+[\p{Lu}][\p{L}\p{M}&.'’-]*){0,4}\s+(?:University|College|School|Institute|Academy|Polytechnic)\b/gu, '[EDUCATION PROVIDER REDACTED]');

    const finalPass = recognize(redacted);
    if (finalPass.people.length || finalPass.organizations.length || finalPass.places.length) {
      return { ok: false, reason: 'Some names or organisations could not be confidently redacted; manual review is required.' };
    }
  } catch (error) {
    return { ok: false, reason: 'Local CV redaction could not be completed; manual review is required.' };
  }

  if (/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i.test(redacted) ||
    /\b\d{9}[vVxX]\b|\b\d{12}\b/.test(redacted)) {
    return { ok: false, reason: 'A direct identifier may remain in the CV; manual review is required.' };
  }

  return { ok: true, text: redacted.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() };
}

module.exports = { RedactCvText, CreateLocalEntityRecognizer };
