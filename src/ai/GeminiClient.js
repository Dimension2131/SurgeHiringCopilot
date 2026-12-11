'use strict';

const { ValidateApplicationAssessment } = require('../applications/ApplicationAssessment');
const { IsCvAssessableCriterion } = require('../applications/ApplicationScoring');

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

  // I return a canned list in mock mode, so automated tests and local development never call the real API.
  async function GenerateSkills(jobDescription, jobTitle) {
    if (config.aiMode === 'mock') return ValidateSkills({ skills: [
      { name: 'Role-specific technical knowledge', category: 'MUST_HAVE', weight: 5 },
      { name: 'Problem solving', category: 'MUST_HAVE', weight: 4 },
      { name: 'Clear communication', category: 'MUST_HAVE', weight: 3 },
      { name: 'Relevant industry experience', category: 'NICE_TO_HAVE', weight: 2 },
    ] });
    if (!config.geminiApiKey || !GeminiModels.length) throw new Error('Live AI mode needs GEMINI_API_KEY and GEMINI_MODELS in .env.');
    const safeDescription = RemoveSensitiveText(jobDescription);
    const safeTitle = RemoveSensitiveText(jobTitle);
    const prompt = 'Create a concise, job-relevant skills list for the role "' + safeTitle + '" using only the job description below. Separate essential skills as MUST_HAVE and beneficial skills as NICE_TO_HAVE. Assign each skill an importance weight from 1 (lowest) to 5 (highest). Return skills only; do not infer protected characteristics or include personal details.\n\n' + safeDescription;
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

  // I draft a vacancy advert through Gemini's real streaming endpoint and keep the ordered model fallback.
  async function GenerateAdvert(details, onProgress) {
    if (config.aiMode === 'mock') {
      const advert = '# ' + details.jobTitle + '\n\n' + details.jobTitle + ' — ' + details.location + ' (' + details.workArrangement + ')\n\nWe are looking for a motivated ' + details.seniority.toLowerCase() + ' professional to join our team.\n\n**What you will do**\n' + details.jobDescription.slice(0, 1800) + '\n\n**What we are looking for**\n' + details.skills.map((skill) => '- ' + skill.name).join('\n') + '\n\n**Location:** ' + details.location + '\n**Work arrangement:** ' + details.workArrangement + '\n**Positions:** ' + details.positions;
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
    const prompt = 'Draft a clear, inclusive, attractive job advert using only these vacancy details. Do not invent salary, benefits, company facts, qualifications, experience requirements or deadlines. For internships, do not imply prior professional experience is required. Return the complete advert as plain text with headings.\n\n' + JSON.stringify(safe);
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

  return { GenerateSkills, GenerateAdvert, AssessApplication };
}
module.exports = { CreateGeminiClient, SkillResponseSchema, ApplicationAssessmentResponseSchema, RemoveSensitiveText };
