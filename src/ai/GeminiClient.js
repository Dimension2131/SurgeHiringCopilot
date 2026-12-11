'use strict';

// I describe the exact JSON shape Gemini must return, so the server never has to guess what the model meant.
const AdvertResponseSchema = { type: 'OBJECT', properties: { advert: { type: 'STRING' } }, required: ['advert'] };

const SkillResponseSchema = {
  type: 'OBJECT',
  properties: { skills: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
    name: { type: 'STRING' }, category: { type: 'STRING', enum: ['MUST_HAVE', 'NICE_TO_HAVE'] },
    weight: { type: 'INTEGER', minimum: 1, maximum: 5 },
  }, required: ['name', 'category', 'weight'] } } },
  required: ['skills'],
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

  // I move to another model only when the current model is unavailable, overloaded or returns unusable output.
  function CanFallback(error) {
    return Boolean(error && (error.status === 404 || error.status === 429 ||
      (error.status >= 500 && error.status <= 599) || error.name === 'TimeoutError' ||
      error.name === 'TypeError' || error.fallbackEligible === true));
  }

  // I make one structured-output request to a selected model and validate the answer before accepting it.
  async function GenerateSkillsWithModel(model, prompt) {
    const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(config.geminiApiKey);
    const response = await Fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(config.geminiTimeoutMs),
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', responseSchema: SkillResponseSchema } }) });
    if (!response.ok) {
      const error = new Error('Gemini request failed with HTTP ' + response.status + ' for model ' + model + '.');
      error.status = response.status;
      throw error;
    }
    let data;
    try { data = await response.json(); } catch (error) {
      const invalidResponse = new Error('Gemini returned an unreadable response for model ' + model + '.');
      invalidResponse.fallbackEligible = true;
      throw invalidResponse;
    }
    const text = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts && data.candidates[0].content.parts[0] && data.candidates[0].content.parts[0].text;
    if (typeof text !== 'string') {
      const invalidResponse = new Error('Gemini returned no structured skill list for model ' + model + '.');
      invalidResponse.fallbackEligible = true;
      throw invalidResponse;
    }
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

  // I validate advert text before it can be saved as a draft.
  function ValidateAdvert(value) {
    if (!value || typeof value.advert !== 'string' || value.advert.trim().length < 100 || value.advert.trim().length > 12000) {
      const error = new Error('Gemini returned an invalid job advert.');
      error.fallbackEligible = true;
      throw error;
    }
    return value.advert.trim();
  }

  // I draft a vacancy advert through the same ordered model policy as skills, and mock mode never calls Google.
  async function GenerateAdvert(details) {
    if (config.aiMode === 'mock') {
      return '# ' + details.jobTitle + '\n\n' + details.jobTitle + ' — ' + details.location + ' (' + details.workArrangement + ')\n\nWe are looking for a motivated ' + details.seniority.toLowerCase() + ' professional to join our team.\n\n**What you will do**\n' + details.jobDescription.slice(0, 1800) + '\n\n**What we are looking for**\n' + details.skills.map((skill) => '- ' + skill.name).join('\n') + '\n\n**Location:** ' + details.location + '\n**Work arrangement:** ' + details.workArrangement + '\n**Positions:** ' + details.positions;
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
        const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(config.geminiApiKey);
        const response = await Fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(config.geminiTimeoutMs),
          body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', responseSchema: AdvertResponseSchema } }) });
        if (!response.ok) { const error = new Error('Gemini request failed with HTTP ' + response.status + ' for model ' + model + '.'); error.status = response.status; throw error; }
        let data;
        try { data = await response.json(); } catch (parseError) { const invalid = new Error('Gemini returned an unreadable advert response for model ' + model + '.'); invalid.fallbackEligible = true; throw invalid; }
        const text = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts && data.candidates[0].content.parts[0] && data.candidates[0].content.parts[0].text;
        if (typeof text !== 'string') { const error = new Error('Gemini returned no structured advert for model ' + model + '.'); error.fallbackEligible = true; throw error; }
        let parsed;
        try { parsed = JSON.parse(text); } catch (error) { const invalid = new Error('Gemini returned invalid advert JSON for model ' + model + '.'); invalid.fallbackEligible = true; throw invalid; }
        return ValidateAdvert(parsed);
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

  return { GenerateSkills, GenerateAdvert };
}
module.exports = { CreateGeminiClient, SkillResponseSchema, AdvertResponseSchema, RemoveSensitiveText };
