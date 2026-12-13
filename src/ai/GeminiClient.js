'use strict';

const { ValidateApplicationAssessment } = require('../applications/ApplicationAssessment');
const { IsCvAssessableCriterion } = require('../applications/ApplicationScoring');
const { OutcomeKinds, OutcomeLimits, OutcomeInstructions, ComposeOutcomeMessage } = require('../config/OutcomeMessageRules');

const SkillResponseSchema = {
  type: 'OBJECT',
  properties: { skills: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
    name: { type: 'STRING' }, category: { type: 'STRING', enum: ['MUST_HAVE', 'NICE_TO_HAVE'] },
    weight: { type: 'INTEGER', minimum: 1, maximum: 5 },
  }, required: ['name', 'category', 'weight'] } } },
  required: ['skills'],
};

const ApplicationAssessmentResponseSchema = {
  type: 'OBJECT',
  properties: {
    profile: { type: 'OBJECT', properties: {
      qualifications: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
        qualification: { type: 'STRING' }, fieldOfStudy: { type: 'STRING' }, year: { type: 'STRING' }, evidenceQuote: { type: 'STRING' },
      }, required: ['qualification', 'fieldOfStudy', 'year', 'evidenceQuote'] } },
      experience: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
        role: { type: 'STRING' }, duration: { type: 'STRING' }, responsibilities: { type: 'STRING' }, evidenceQuote: { type: 'STRING' },
      }, required: ['role', 'duration', 'responsibilities', 'evidenceQuote'] } },
      skills: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
        standardName: { type: 'STRING' }, wording: { type: 'STRING' }, evidenceQuote: { type: 'STRING' }, yearsIfStated: { type: 'STRING' },
      }, required: ['standardName', 'wording', 'evidenceQuote', 'yearsIfStated'] } },
      otherSkills: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
        standardName: { type: 'STRING' }, wording: { type: 'STRING' }, evidenceQuote: { type: 'STRING' }, yearsIfStated: { type: 'STRING' },
      }, required: ['standardName', 'wording', 'evidenceQuote', 'yearsIfStated'] } },
    }, required: ['qualifications', 'experience', 'skills', 'otherSkills'] },
    judgements: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
      skillName: { type: 'STRING' }, judgement: { type: 'STRING', enum: ['MET', 'PARTIAL', 'NOT_FOUND'] },
      evidenceQuote: { type: 'STRING' }, explanation: { type: 'STRING' },
    }, required: ['skillName', 'judgement', 'evidenceQuote', 'explanation'] } },
  },
  required: ['profile', 'judgements'],
};

const OutcomeResponseSchema = {
  type: 'OBJECT',
  properties: { subject: { type: 'STRING' }, paragraph: { type: 'STRING' } },
  required: ['subject', 'paragraph'],
};

// I remove the contact and identity patterns the decision file says must never reach an AI provider.
function RemoveSensitiveText(value) {
  return String(value || '')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[email removed]')
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, '[URL removed]')
    .replace(/\b\d{9}[vVxX]\b|\b\d{12}\b/g, '[NIC removed]')
    .replace(/\b(?:\+?\d{1,3}[ .()-]?)?(?:\d[ .()-]?){9,12}\b/g, '[phone removed]');
}

// I create one Gemini client for both live calls and predictable mock-mode tests.
function CreateGeminiClient(config, fetchFunction) {
  const Fetch = fetchFunction || global.fetch;
  const GeminiModels = Array.isArray(config.geminiModels) && config.geminiModels.length
    ? [...new Set(config.geminiModels)]
    : config.geminiModel ? [config.geminiModel] : [];

  // I validate every returned skill before allowing it into the requisition database.
  function ValidateSkills(value) {
    if (!value || !Array.isArray(value.skills) || value.skills.length < 1 || value.skills.length > 40) throw new Error('Gemini returned an invalid skill list.');
    const seen = new Set();
    return value.skills.map((skill) => {
      if (!skill || typeof skill.name !== 'string' || !skill.name.trim() || skill.name.trim().length > 100 ||
        !['MUST_HAVE', 'NICE_TO_HAVE'].includes(skill.category) || !Number.isInteger(skill.weight) || skill.weight < 1 || skill.weight > 5) throw new Error('Gemini returned an invalid skill.');
      const key = skill.category + ':' + skill.name.trim().toLowerCase();
      if (seen.has(key)) throw new Error('Gemini returned a duplicate skill.');
      seen.add(key);
      return { name: skill.name.trim(), category: skill.category, weight: skill.weight };
    });
  }

  // I send one structured request and return its text, keeping response parsing and fallback errors consistent.
  async function RequestStructuredText(model, prompt, schema, purpose) {
    const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(config.geminiApiKey);
    const response = await Fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(config.geminiTimeoutMs),
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', responseSchema: schema } }) });
    if (!response.ok) {
      const error = new Error('Gemini ' + purpose + ' failed with HTTP ' + response.status + ' for model ' + model + '.');
      error.status = response.status;
      throw error;
    }
    let data;
    try { data = await response.json(); } catch (error) {
      const invalid = new Error('Gemini returned an unreadable ' + purpose + ' for model ' + model + '.');
      invalid.fallbackEligible = true;
      throw invalid;
    }
    const text = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts && data.candidates[0].content.parts[0] && data.candidates[0].content.parts[0].text;
    if (typeof text !== 'string') {
      const invalid = new Error('Gemini returned no ' + purpose + ' for model ' + model + '.');
      invalid.fallbackEligible = true;
      throw invalid;
    }
    return text;
  }

  // I move to another model only when the current model is unavailable, overloaded or returns unusable output.
  function CanFallback(error) {
    return Boolean(error && (error.status === 404 || error.status === 429 ||
      (error.status >= 500 && error.status <= 599) || error.name === 'TimeoutError' ||
      error.name === 'TypeError' || error.fallbackEligible === true));
  }

  // I make one structured-output request to a selected model and validate the answer before accepting it.
  async function GenerateSkillsWithModel(model, prompt) {
    const text = await RequestStructuredText(model, prompt, SkillResponseSchema, 'skill list');
    let parsed;
    try { parsed = JSON.parse(text); } catch (error) {
      const invalidResponse = new Error('Gemini returned invalid JSON for model ' + model + '.');
      invalidResponse.fallbackEligible = true;
      throw invalidResponse;
    }
    try { return ValidateSkills(parsed); } catch (error) {
      error.fallbackEligible = true;
      throw error;
    }
  }

  // I read named bullet sections so mock mode reflects the supplied job description instead of inventing generic skills.
  function ReadBulletSection(description, headings) {
    const lines = String(description || '').split(/\r?\n/);
    const wanted = new Set(headings.map((heading) => heading.toLowerCase()));
    let active = false;
    const items = [];
    for (const rawLine of lines) {
      const line = rawLine.trim();
      const heading = line.replace(/[:：]$/, '').toLowerCase();
      if (wanted.has(heading)) { active = true; continue; }
      if (/^[A-Za-z][A-Za-z /&-]{1,45}:?$/.test(line) && !/^[-*•]/.test(line)) { active = false; }
      if (active && /^[-*•]/.test(line)) {
        const item = line.replace(/^[-*•]\s*/, '').replace(/[.;]+$/, '').trim();
        if (item) items.push(item);
      }
    }
    return [...new Set(items)];
  }

  // I retain plain-text section content such as experience requirements without forcing it into a bullet list.
  function ReadTextSection(description, headings) {
    const lines = String(description || '').split(/\r?\n/);
    const wanted = new Set(headings.map((heading) => heading.toLowerCase()));
    let active = false;
    const content = [];
    for (const rawLine of lines) {
      const line = rawLine.trim();
      const heading = line.replace(/[:：]$/, '').toLowerCase();
      if (wanted.has(heading)) { active = true; continue; }
      if (/^[A-Za-z][A-Za-z /&-]{1,45}:?$/.test(line) && !/^[-*•]/.test(line)) { active = false; }
      if (active && line) content.push(line.replace(/^[-*•]\s*/, ''));
    }
    return content.join(' ').trim();
  }

  // I derive demo skills from the same labelled sections HR supplied, rather than showing unrelated canned values.
  function ExtractSkillsFromDescription(description) {
    const essential = ReadBulletSection(description, ['essential skills', 'required skills', 'must-have skills', 'must have skills']);
    const desirable = ReadBulletSection(description, ['nice-to-have skills', 'nice to have skills', 'desirable skills', 'preferred skills']);
    const skills = [
      ...essential.map((name) => ({ name, category: 'MUST_HAVE', weight: 5 })),
      ...desirable.map((name) => ({ name, category: 'NICE_TO_HAVE', weight: 2 })),
    ];
    if (!skills.length) {
      const responsibilities = ReadBulletSection(description, ['responsibilities', 'what you will do', 'what you will be doing']);
      responsibilities.slice(0, 8).forEach((item) => skills.push({ name: item.replace(/^(assist with|help with|participate in|work with)\s+/i, ''), category: 'MUST_HAVE', weight: 3 }));
    }
    return ValidateSkills({ skills: skills.slice(0, 40) });
  }

  // I keep mock mode deterministic while still deriving useful, role-specific skills from the supplied description.
  async function GenerateSkills(jobDescription, jobTitle) {
    if (config.aiMode === 'mock') return ExtractSkillsFromDescription(jobDescription);
    if (!config.geminiApiKey || !GeminiModels.length) throw new Error('Live AI mode needs GEMINI_API_KEY and GEMINI_MODELS in .env.');
    const safeDescription = RemoveSensitiveText(jobDescription);
    const safeTitle = RemoveSensitiveText(jobTitle);
    const prompt = 'Extract a concise, specific skills list for the role "' + safeTitle + '" using only the job description below. Prioritise items explicitly listed under Essential skills, Required skills or Must-have skills as MUST_HAVE; items under Nice-to-have, Desirable or Preferred skills are NICE_TO_HAVE. Preserve the meaning of each listed skill but shorten it to a clear skill name. Do not replace explicit skills with generic items such as communication, problem solving or industry experience unless the description actually lists them. Do not turn responsibilities into skills unless they clearly describe a capability. Deduplicate overlapping items. Assign an importance weight from 1 (lowest) to 5 (highest), with essential skills normally 3–5 and nice-to-have skills normally 1–3. Return skills only; do not infer qualifications, experience, protected characteristics or personal details.\n\nJOB DESCRIPTION:\n' + safeDescription;
    const failures = [];
    let retryableFailure = null;
    for (const model of GeminiModels) {
      try {
        return await GenerateSkillsWithModel(model, prompt);
      } catch (error) {
        failures.push({ model, message: error.message });
        if (error.status === 429 || (error.status >= 500 && error.status <= 599) || error.name === 'TimeoutError' || error.name === 'TypeError') {
          retryableFailure = retryableFailure || error;
        }
        if (!CanFallback(error)) throw error;
      }
    }
    const failure = new Error('All configured Gemini models failed: ' + failures.map((item) => item.model + ' (' + item.message + ')').join('; '));
    if (retryableFailure) {
      failure.status = retryableFailure.status;
      failure.name = retryableFailure.name;
    }
    failure.modelFailures = failures;
    throw failure;
  }

  // I ask Gemini to describe only redacted qualifications, experience and skills, then verify every quotation locally.
  async function GenerateApplicationAssessmentWithModel(model, prompt, redactedText, rubric) {
    const text = await RequestStructuredText(model, prompt, ApplicationAssessmentResponseSchema, 'application assessment');
    let parsed;
    try { parsed = JSON.parse(text); } catch (error) {
      const invalid = new Error('Gemini returned invalid application assessment JSON for model ' + model + '.');
      invalid.fallbackEligible = true;
      throw invalid;
    }
    try { return ValidateApplicationAssessment(parsed, redactedText, rubric); } catch (error) {
      error.fallbackEligible = true;
      throw error;
    }
  }

  // I assess each vacancy skill separately and let application code calculate every score from its saved weight.
  async function AssessApplication(redactedCvText, rubric) {
    const cvRubric = (Array.isArray(rubric) ? rubric : []).filter(IsCvAssessableCriterion);
    if (!cvRubric.length) throw new Error('No CV-assessable vacancy skills are configured.');
    const safeText = RemoveSensitiveText(redactedCvText);

    if (config.aiMode === 'mock') {
      const mock = {
        profile: { qualifications: [], experience: [], skills: [], otherSkills: [] },
        judgements: cvRubric.map((criterion) => ({ skillName: criterion.name, judgement: 'NOT_FOUND', evidenceQuote: '', explanation: 'No supporting evidence found in the CV' })),
      };
      return ValidateApplicationAssessment(mock, safeText, cvRubric);
    }

    if (!config.geminiApiKey || !GeminiModels.length) throw new Error('Live AI mode needs GEMINI_API_KEY and GEMINI_MODELS in .env.');
    const safeRubric = cvRubric.map((criterion) => ({ name: RemoveSensitiveText(criterion.name), category: criterion.category, weight: criterion.weight }));
    const prompt = `Assess this anonymised CV against the supplied vacancy skills. The CV has already been redacted locally. Never identify the candidate, employer, school, university or location. Do not infer facts. Return only the schema fields. For every skill return exactly one judgement: MET for clear supporting evidence, PARTIAL for incomplete or developing evidence, NOT_FOUND when the CV contains no supporting evidence. For MET and PARTIAL, provide a short exact quotation copied verbatim from the redacted CV. For NOT_FOUND, evidenceQuote must be an empty string and explanation must be exactly "No supporting evidence found in the CV". The profile must retain qualifications and experience without employer or educational institution names. Keep wording and years exactly as written. Include spoken languages only when a vacancy skill explicitly names a language. Do not include general interview criteria.

VACANCY SKILLS:
${JSON.stringify(safeRubric)}

REDACTED CV TEXT:
${safeText}`;
    const failures = [];
    let retryableFailure = null;
    let unusableResponse = false;

    for (const model of GeminiModels) {
      try {
        return await GenerateApplicationAssessmentWithModel(model, prompt, safeText, cvRubric);
      } catch (error) {
        failures.push({ model, message: error.message });
        if (error.status === 429 || (error.status >= 500 && error.status <= 599) || error.name === 'TimeoutError' || error.name === 'TypeError') {
          retryableFailure = retryableFailure || error;
        }
        if (error.fallbackEligible) unusableResponse = true;
        if (!CanFallback(error)) throw error;
      }
    }

    const failure = new Error('All configured Gemini models failed to produce a usable application assessment: ' + failures.map((item) => item.model + ' (' + item.message + ')').join('; '));
    if (retryableFailure) {
      failure.status = retryableFailure.status;
      failure.name = retryableFailure.name;
    } else if (unusableResponse) {
      failure.unusableResponse = true;
    }
    failure.modelFailures = failures;
    throw failure;
  }

  // I read Gemini's server-sent events and pass each complete text update to the durable job queue.
  async function ReadGeminiStream(response, onProgress) {
    if (!response.body || typeof response.body.getReader !== 'function') {
      const error = new Error('Gemini did not provide a readable advert stream.');
      error.fallbackEligible = true;
      throw error;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    let output = '';
    let eventData = [];

    // I process one server-sent event and ignore events that contain no candidate text.
    function ProcessEvent() {
      if (!eventData.length) return;
      const eventText = eventData.join('\n');
      eventData = [];
      if (eventText === '[DONE]') return;
      let data;
      try { data = JSON.parse(eventText); } catch (error) {
        const invalid = new Error('Gemini returned an unreadable advert stream event.');
        invalid.fallbackEligible = true;
        throw invalid;
      }
      const parts = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
      if (!Array.isArray(parts)) return;
      const text = parts.map((part) => part && typeof part.text === 'string' ? part.text : '').join('');
      if (!text) return;
      output += text;
      if (onProgress) onProgress(output, 'STREAMING');
    }

    // I collect data lines until the blank line that ends each server-sent event.
    function ProcessLine(line) {
      if (line === '') { ProcessEvent(); return; }
      if (line.startsWith(':')) return;
      if (line.startsWith('data:')) eventData.push(line.slice(5).trimStart());
    }

    while (true) {
      const chunk = await reader.read();
      pending += decoder.decode(chunk.value || new Uint8Array(), { stream: !chunk.done });
      const lines = pending.split(/\r?\n/);
      pending = lines.pop();
      lines.forEach(ProcessLine);
      if (chunk.done) break;
    }
    if (pending) ProcessLine(pending);
    ProcessEvent();
    if (!output.trim()) {
      const error = new Error('Gemini returned an empty advert stream.');
      error.fallbackEligible = true;
      throw error;
    }
    return output;
  }

  // I validate advert text before it can be saved as a draft.
  function ValidateAdvert(value) {
    if (!value || typeof value.advert !== 'string' || value.advert.trim().length < 100 || value.advert.trim().length > 12000) {
      const error = new Error('Gemini returned an invalid job advert.');
      error.fallbackEligible = true;
      throw error;
    }
    return value.advert.trim();
  }

  // I build a structured demo advert from the supplied sections without copying the original description wholesale.
  function BuildMockAdvert(details) {
    const description = String(details.jobDescription || '');
    const responsibilities = ReadBulletSection(description, ['responsibilities', 'what you will do', 'what you will be doing']);
    const essential = ReadBulletSection(description, ['essential skills', 'required skills', 'must-have skills', 'must have skills']);
    const desirable = ReadBulletSection(description, ['nice-to-have skills', 'nice to have skills', 'desirable skills', 'preferred skills']);
    const experience = ReadTextSection(description, ['experience', 'experience required']);
    const firstParagraph = description.split(/\r?\n\s*\r?\n/).map((part) => part.trim()).find((part) => part && !/^(responsibilities|essential skills|nice-to-have skills|nice to have skills|experience)\s*$/i.test(part)) || '';
    const values = description.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !/^[-*•]/.test(line) && /we value|our team|our approach/i.test(line));
    const sections = ['# ' + details.jobTitle, '', '**' + details.seniority.charAt(0) + details.seniority.slice(1).toLowerCase() + ' · ' + details.workArrangement + '**', ''];
    sections.push(firstParagraph || 'Join the team as our ' + details.jobTitle + '.');
    if (responsibilities.length) sections.push('', '## What you will do', ...responsibilities.map((item) => '- ' + item));
    if (essential.length) sections.push('', '## Essential skills', ...essential.map((item) => '- ' + item));
    if (desirable.length) sections.push('', '## Nice to have', ...desirable.map((item) => '- ' + item));
    if (experience) sections.push('', '## Experience', experience);
    if (values.length) sections.push('', values.join(' '));
    sections.push('', '## Role details', '- **Location:** ' + details.location, '- **Work arrangement:** ' + details.workArrangement, '- **Open positions:** ' + details.positions);
    return sections.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  // I draft a vacancy advert with source-grounded sections and keep the ordered model fallback.
  async function GenerateAdvert(details, onProgress) {
    if (config.aiMode === 'mock') {
      const advert = BuildMockAdvert(details);
      if (onProgress) onProgress(advert, 'STAGED');
      return advert;
    }
    if (!config.geminiApiKey || !GeminiModels.length) throw new Error('Live AI mode needs GEMINI_API_KEY and GEMINI_MODELS in .env.');
    const safe = {
      jobTitle: RemoveSensitiveText(details.jobTitle), seniority: details.seniority,
      location: RemoveSensitiveText(details.location), workArrangement: details.workArrangement,
      positions: details.positions, jobDescription: RemoveSensitiveText(details.jobDescription),
      skills: details.skills.map((skill) => ({ name: RemoveSensitiveText(skill.name), category: skill.category })),
    };
    const prompt = 'Act as an experienced in-house talent acquisition writer. Rewrite the Project Lead description into a polished, candidate-facing vacancy advert; do not paste the job description back unchanged or merely add a title. Reorganise and lightly edit the source into a concise opening summary followed by clearly labelled sections: Responsibilities, Essential skills, Nice to have (only when supplied), and Experience (only when supplied). Keep every material responsibility and requirement, remove repetition, improve grammar and make bullet wording parallel and easy to scan. Use natural, professional language and an inclusive tone. Keep the seniority appropriate: for internships, do not imply professional experience is required when the source says it is not. Do not invent salary, benefits, company facts, qualifications, experience requirements, deadlines, technologies or duties. Do not add unsupported marketing claims. Include location, work arrangement and number of positions only in a short role-details section. Return the complete advert as plain text with headings, not commentary.\n\nSOURCE VACANCY DETAILS:\n' + JSON.stringify(safe);
    const failures = [];
    let retryableFailure = null;
    for (const model of GeminiModels) {
      try {
        if (onProgress) onProgress('', 'STREAMING');
        const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':streamGenerateContent?alt=sse&key=' + encodeURIComponent(config.geminiApiKey);
        const response = await Fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(config.geminiTimeoutMs),
          body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }] }) });
        if (!response.ok) { const error = new Error('Gemini request failed with HTTP ' + response.status + ' for model ' + model + '.'); error.status = response.status; throw error; }
        const text = await ReadGeminiStream(response, onProgress);
        return ValidateAdvert({ advert: text });
      } catch (error) {
        failures.push({ model, message: error.message });
        if (error.status === 429 || (error.status >= 500 && error.status <= 599) || error.name === 'TimeoutError' || error.name === 'TypeError') retryableFailure = retryableFailure || error;
        if (!CanFallback(error)) throw error;
      }
    }
    const failure = new Error('All configured Gemini models failed: ' + failures.map((item) => item.model + ' (' + item.message + ')').join('; '));
    if (retryableFailure) { failure.status = retryableFailure.status; failure.name = retryableFailure.name; }
    failure.modelFailures = failures;
    throw failure;
  }

  // I keep mock mode predictable: one fixed subject and paragraph per kind of outcome, built only from the job title.
  function BuildMockOutcome(outcome, jobTitle) {
    if (outcome === OutcomeKinds.HIRE) {
      return { subject: 'Your application for ' + jobTitle,
        paragraph: 'Thank you for your time and effort during the interviews for the ' + jobTitle + ' role. We are pleased to tell you that the hiring team has decided to move forward with you. Our HR team will be in touch with you soon about the next steps.' };
    }
    if (outcome === OutcomeKinds.NOT_SELECTED_FILLED) {
      return { subject: 'Your application for ' + jobTitle,
        paragraph: 'Thank you for applying for the ' + jobTitle + ' role and for the time you gave us. All the positions for this role have now been filled, so we will not be taking your application further. We appreciate your interest and wish you every success.' };
    }
    if (outcome === OutcomeKinds.VACANCY_WITHDRAWN) {
      return { subject: 'Your application for ' + jobTitle,
        paragraph: 'Thank you for applying for the ' + jobTitle + ' role. We have withdrawn this vacancy, so we will not be taking your application further, and we are sorry for the inconvenience. We appreciate your interest and wish you every success.' };
    }
    return { subject: 'Your application for ' + jobTitle,
      paragraph: 'Thank you for applying for the ' + jobTitle + ' role and for the time you gave us. After careful consideration, the hiring team has decided not to take your application further on this occasion. We appreciate your interest and wish you every success.' };
  }

  // I check the AI's outcome text before anyone can send it: a usable subject, a paragraph of sensible length, and
  // no email address, link or number pattern that the AI should never have been able to produce.
  function ValidateOutcome(value) {
    const isText = value && typeof value.subject === 'string' && typeof value.paragraph === 'string';
    const subject = isText ? value.subject.trim() : '';
    const paragraph = isText ? value.paragraph.trim() : '';
    const isLengthOk = subject.length > 0 && subject.length <= OutcomeLimits.SUBJECT_MAX_CHARACTERS &&
      paragraph.length >= OutcomeLimits.AI_PARAGRAPH_MIN_CHARACTERS && paragraph.length <= OutcomeLimits.AI_PARAGRAPH_MAX_CHARACTERS;
    if (!isLengthOk || RemoveSensitiveText(paragraph) !== paragraph || RemoveSensitiveText(subject) !== subject) {
      const invalid = new Error('Gemini returned an unusable outcome message.');
      invalid.fallbackEligible = true;
      throw invalid;
    }
    return { subject, paragraph };
  }

  // I draft the message HR will review for one outcome. The AI sees only the kind of outcome and the job title: no
  // name, no score, no note, no interviewer. My code adds the greeting (with a name marker) and the sign-off.
  async function DraftOutcomeMessage({ outcome, jobTitle }) {
    const safeTitle = RemoveSensitiveText(jobTitle);
    if (config.aiMode === 'mock') {
      const mock = BuildMockOutcome(outcome, safeTitle);
      return { subject: mock.subject, body: ComposeOutcomeMessage(mock.paragraph) };
    }
    if (!config.geminiApiKey || !GeminiModels.length) throw new Error('Live AI mode needs GEMINI_API_KEY and GEMINI_MODELS in .env.');
    const prompt = 'Write a short, kind, professional email to a job candidate about the role \"' + safeTitle + '\". ' + OutcomeInstructions[outcome] +
      ' Return a subject and one paragraph of two to four sentences. Do not write a greeting, a sign-off or any name; they are added separately. Do not invent facts, dates, links or contact details.';
    const failures = [];
    let retryableFailure = null;
    for (const model of GeminiModels) {
      try {
        const text = await RequestStructuredText(model, prompt, OutcomeResponseSchema, 'outcome message');
        let parsed;
        try { parsed = JSON.parse(text); } catch (error) { error.fallbackEligible = true; throw error; }
        const checked = ValidateOutcome(parsed);
        return { subject: checked.subject, body: ComposeOutcomeMessage(checked.paragraph) };
      } catch (error) {
        failures.push({ model, message: error.message });
        if (error.status === 429 || (error.status >= 500 && error.status <= 599) || error.name === 'TimeoutError' || error.name === 'TypeError') retryableFailure = retryableFailure || error;
        if (!CanFallback(error)) throw error;
      }
    }
    const failure = new Error('All configured Gemini models failed: ' + failures.map((item) => item.model + ' (' + item.message + ')').join('; '));
    if (retryableFailure) { failure.status = retryableFailure.status; failure.name = retryableFailure.name; }
    failure.modelFailures = failures;
    throw failure;
  }

  return { GenerateSkills, GenerateAdvert, AssessApplication, DraftOutcomeMessage };
}
module.exports = { CreateGeminiClient, SkillResponseSchema, ApplicationAssessmentResponseSchema, RemoveSensitiveText };
