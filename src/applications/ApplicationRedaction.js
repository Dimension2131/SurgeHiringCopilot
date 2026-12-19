'use strict';

// Escapes entity text before it goes into a regular expression, because names come from CV content.
function EscapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Loads the local entity recogniser only when a CV needs processing, so missing NLP support is sent to manual review safely.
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

// Terms the local recogniser often mislabels as a person, organisation or place although they are skills or tools.
// An entity is kept only when it equals one of these exactly; "Jenkins Smith" is still a person and is redacted.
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

// Returns a predicate that says whether a recogniser hit is really a skill or tool: it equals an allowlisted term, or
// it is a whole-word part of a vacancy skill name. A person hit written after a title (Mr Jenkins) is never kept.
function CreateSkillEntityFilter(protectedTerms) {
  const allowed = new Set(TechTermAllowlist);
  const skillKeys = (Array.isArray(protectedTerms) ? protectedTerms : []).map(EntityKey).filter((key) => key.length > 1);
  return function IsSkillEntity(kind, entity, text) {
    const key = EntityKey(entity);
    if (key.length < 2) return false;
    const isSkill = allowed.has(key) || skillKeys.some((skillKey) => (' ' + skillKey + ' ').includes(' ' + key + ' '));
    if (!isSkill) return false;
    if (kind === 'people' && new RegExp(PersonTitlePattern + EscapeRegExp(entity) + '(?![\\p{L}\\p{N}])', 'iu').test(text)) return false;
    return true;
  };
}

// Returns the entities that still need redacting. The recogniser often returns a whole skills list as one entity
// ("Amazon Web Services, Operating Systems,"), so an entity is split at commas, slashes and "and"; parts that are skills
// are dropped and the rest are kept as separate entities. An entity with no skill part is returned unchanged.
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

// Returns true when a digit run is a phone number rather than a list of years or plain numbers: year lists such as
// "2019 2021 2023" and runs of one- or two-digit groups that do not start with + or 0 are not phones.
function IsPhoneNumber(match) {
  const groups = match.split(/[ .()-]+/).filter(Boolean);
  const digits = match.replace(/\D/g, '');
  if (digits.length < 9 || digits.length > 13) return false;
  if (groups.every((group) => /^(?:19|20)\d{2}$/.test(group))) return false;
  if (groups.every((group) => group.length <= 2) && !/^\s*[+0]/.test(match)) return false;
  return true;
}

// Replaces detected names as complete phrases, rather than deleting individual words that might be skills.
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

// Removes labelled personal details, direct identifiers, organisations and education providers before any CV text
// reaches Gemini. options.protectedTerms lists the vacancy's skill names, which are never redacted as entities.
// Returns { ok: true, text } or { ok: false, reason }; anything that cannot be redacted confidently fails closed to
// manual review.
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

  try {
    const recognised = recognize(redacted);
    if (!recognised || !Array.isArray(recognised.people) || !Array.isArray(recognised.organizations) || !Array.isArray(recognised.places)) {
      return { ok: false, reason: 'Local name and organisation detection returned an incomplete result; manual review is required.' };
    }
    const firstPass = WithoutSkillEntities(recognised, redacted, isSkillEntity);
    redacted = ReplaceEntities(redacted, firstPass.people, '[PERSON REDACTED]');
    redacted = ReplaceEntities(redacted, firstPass.organizations, '[ORGANISATION REDACTED]');
    redacted = ReplaceEntities(redacted, firstPass.places, '[LOCATION REDACTED]');

    // Backstop for a recogniser that misses an entity boundary. Why only strong company suffixes: words such as
    // Systems, Services or Technologies are skills as often as company names. [ \t] keeps a match on one line.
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
