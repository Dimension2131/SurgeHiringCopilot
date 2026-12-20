'use strict';

function EscapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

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

const TechTermAllowlist = Object.freeze([
  'amazon web services', 'aws', 'microsoft azure', 'azure', 'google cloud', 'google cloud platform', 'gcp', 'power bi', 'jenkins', 'cassandra',
  'phoenix', 'salesforce', 'oracle', 'tableau', 'snowflake', 'databricks', 'spark', 'kafka', 'redis', 'elasticsearch', 'hadoop', 'kubernetes',
  'docker', 'terraform', 'ansible', 'flask', 'django', 'laravel', 'spring', 'hibernate', 'angular', 'react', 'vue', 'node.js', 'python', 'java',
  'excel', 'microsoft excel', 'microsoft office', 'sap', 'servicenow', 'jira', 'confluence', 'github', 'gitlab', 'bitbucket', 'linux', 'ubuntu',
  'windows', 'android', 'ios', 'swift', 'kotlin', 'rust', 'ruby', 'rails', 'matlab', 'unity', 'figma', 'photoshop', 'postman', 'selenium',
  'cypress', 'splunk', 'grafana', 'prometheus', 'nagios', 'zabbix', 'tomcat', 'nginx', 'apache', 'heroku', 'firebase', 'mongodb', 'postgresql',
  'mysql', 'sqlite', 'airflow', 'dynamics 365', 'workday', 'zendesk', 'hubspot', 'shopify', 'magento', 'wordpress', 'drupal', 'slack',
  'operating systems', 'distributed systems', 'cloud technologies', 'cloud computing', 'customer services', 'customer service',
  'information systems', 'information technology', 'computer science', 'data structures', 'machine learning', 'software engineering',
  'project management', 'business analysis', 'systems analysis', 'network security', 'cyber security', 'web services', 'web development',
  'database management', 'google analytics', 'technical support', 'financial services', 'management information systems',
]);

const PersonTitlePattern = '(?:Mr|Mrs|Ms|Miss|Dr|Prof|Eng|Rev|Sir)\\.?\\s+';

function EntityKey(value) {
  return String(value || '').toLowerCase().replace(/[^\p{L}\p{N}+#.]+/gu, ' ').trim();
}

function CreateSkillEntityFilter(protectedTerms) {
  const allowed = new Set(TechTermAllowlist);
  const skillKeys = (Array.isArray(protectedTerms) ? protectedTerms : []).map(EntityKey).filter((key) => key.length > 1);
  // Single words that belong to a known skill phrase ("Computer" in "Computer Science"). The detector often tags these on its own
  // as a place or organisation once the rest of the phrase has been changed. Never applied to people.
  const skillWords = new Set();
  for (const phrase of [...allowed, ...skillKeys]) for (const word of String(phrase).split(' ')) if (word.length >= 4) skillWords.add(word);
  return function IsSkillEntity(kind, entity, text) {
    const key = EntityKey(entity);
    if (key.length < 2) return false;
    const isSkill = allowed.has(key) || skillKeys.some((skillKey) => (' ' + skillKey + ' ').includes(' ' + key + ' ')) ||
      (kind !== 'people' && !key.includes(' ') && skillWords.has(key));
    if (!isSkill) return false;
    if (kind === 'people' && new RegExp(PersonTitlePattern + EscapeRegExp(entity) + '(?![\\p{L}\\p{N}])', 'iu').test(text)) return false;
    return true;
  };
}

function WithoutSkillEntities(entities, text, isSkillEntity) {
  const result = {};
  for (const kind of ['people', 'organizations', 'places']) {
    result[kind] = entities[kind].flatMap((entity) => {
      const parts = String(entity).split(/\s*(?:[,;/|]|\band\b)\s*/i).map((part) => part.replace(/^[\s.,;:]+|[\s.,;:]+$/g, '')).filter(Boolean);
      if (!parts.some((part) => isSkillEntity(kind, part, text))) return [entity];
      return parts.filter((part) => !isSkillEntity(kind, part, text));
    });
  }
  return result;
}

function IsPhoneNumber(match) {
  const groups = match.split(/[ .()-]+/).filter(Boolean);
  const digits = match.replace(/\D/g, '');
  if (digits.length < 9 || digits.length > 13) return false;
  if (groups.every((group) => /^(?:19|20)\d{2}$/.test(group))) return false;
  if (groups.every((group) => group.length <= 2) && !/^\s*[+0]/.test(match)) return false;
  return true;
}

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

const NameStopWords = new Set(['curriculum', 'vitae', 'resume', 'cv', 'summary', 'profile', 'education', 'skills', 'experience', 'projects', 'objective', 'contact', 'references']);

// Names the system already knows (the applicant's registered name and email) are removed with exact matching,
// because a general-purpose name detector often misses Sri Lankan and other non-English names.
function RedactKnownIdentity(text, knownNames) {
  const tokens = new Set();
  const phrases = new Set();
  for (const raw of Array.isArray(knownNames) ? knownNames : []) {
    const cleaned = String(raw || '').split('@')[0].replace(/[._+-]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (cleaned.length < 3) continue;
    phrases.add(cleaned);
    for (const part of cleaned.split(' ')) if (part.length >= 3 && !NameStopWords.has(part.toLowerCase())) tokens.add(part);
  }
  let result = ReplaceEntities(text, [...phrases], '[PERSON REDACTED]');
  result = ReplaceEntities(result, [...tokens], '[PERSON REDACTED]');
  return result;
}

// Most CVs start with the applicant's name on its own line. If the first line looks like a person's name, remove it.
function RedactHeaderName(text, isSkillEntity) {
  const lines = text.split('\n');
  const index = lines.findIndex((line) => line.trim());
  if (index < 0) return text;
  const line = lines[index].trim();
  const words = line.split(/\s+/);
  const looksLikeName = words.length >= 1 && words.length <= 4 && line.length <= 50 &&
    words.every((word) => /^[\p{Lu}][\p{L}'’.-]*$/u.test(word)) && !words.some((word) => NameStopWords.has(word.toLowerCase())) &&
    !isSkillEntity('people', line, text);
  if (!looksLikeName) return text;
  lines[index] = '[PERSON REDACTED]';
  return lines.join('\n');
}

function RedactCvText(value, entityRecognizer, options) {
  const source = String(value || '').replaceAll('\u0000', '').trim();
  if (source.length < 20) return { ok: false, reason: 'The CV contains too little readable text for safe assessment.' };

  const recognize = entityRecognizer || CreateLocalEntityRecognizer();
  if (typeof recognize !== 'function') {
    return { ok: false, reason: 'Local name and organisation detection is unavailable; manual review is required.' };
  }

  const isSkillEntity = CreateSkillEntityFilter(options && options.protectedTerms);

  let redacted = source
    .replace(/^\s*(?:full\s+name|name|date\s+of\s+birth|dob|age|gender|sex|marital\s+status|religion|ethnicity|nationality|address|district|nic|national\s+id(?:entity)?\s*(?:number|no)?|passport\s*(?:number|no)?|email|e-mail|phone|mobile)\s*[:\-].*$/gim, '[PERSONAL DETAIL REDACTED]')
    .replace(/^\s*(?:employer|company|organisation|organization|institution|school|university|college)\s*[:\-].*$/gim, '[ORGANISATION REDACTED]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[EMAIL REDACTED]')
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, '[URL REDACTED]')
    .replace(/\b\d{9}[vVxX]\b|\b\d{12}\b/g, '[IDENTIFIER REDACTED]')
    .replace(/\b(?:\+?\d{1,3}[ .()-]?)?(?:\d[ .()-]?){9,12}\b/g, (match) => (IsPhoneNumber(match) ? '[PHONE REDACTED]' : match));

  redacted = RedactKnownIdentity(redacted, options && options.knownNames);
  redacted = RedactHeaderName(redacted, isSkillEntity);

  try {
    const recognised = recognize(redacted);
    if (!recognised || !Array.isArray(recognised.people) || !Array.isArray(recognised.organizations) || !Array.isArray(recognised.places)) {
      return { ok: false, reason: 'Local name and organisation detection returned an incomplete result; manual review is required.' };
    }
    const firstPass = WithoutSkillEntities(recognised, redacted, isSkillEntity);
    redacted = ReplaceEntities(redacted, firstPass.people, '[PERSON REDACTED]');
    redacted = ReplaceEntities(redacted, firstPass.organizations, '[ORGANISATION REDACTED]');
    redacted = ReplaceEntities(redacted, firstPass.places, '[LOCATION REDACTED]');

    redacted = redacted
      .replace(/\b(?:[\p{Lu}][\p{L}\p{N}&.'’-]*[ \t]+){0,5}(?:\(?Pvt\.?\)?[ \t]+)?(?:Ltd\.?|Limited|PLC|Inc\.?|Incorporated|LLC|LLP|Corporation|Corp\.?)\b/gu, '[ORGANISATION REDACTED]')
      .replace(/\b(?:University|College|School|Institute|Academy|Polytechnic)\s+(?:of\s+)?[\p{Lu}][\p{L}\p{M}&.'’-]*(?:\s+[\p{Lu}][\p{L}\p{M}&.'’-]*){0,5}\b/gu, '[EDUCATION PROVIDER REDACTED]')
      .replace(/\b[\p{Lu}][\p{L}\p{M}&.'’-]*(?:\s+[\p{Lu}][\p{L}\p{M}&.'’-]*){0,4}\s+(?:University|College|School|Institute|Academy|Polytechnic)\b/gu, '[EDUCATION PROVIDER REDACTED]');

    const finalPass = WithoutSkillEntities(recognize(redacted), redacted, isSkillEntity);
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

module.exports = { RedactCvText, CreateLocalEntityRecognizer, TechTermAllowlist };
