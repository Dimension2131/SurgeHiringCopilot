'use strict';

const path = require('path');
const { ReadBrand } = require('./Brand');

const ProjectRoot = path.resolve(__dirname, '..', '..');

// Default model order for live mode; one API key is enough.
const DefaultGeminiModels = Object.freeze([
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-4-hydrogen',
]);

// Which configured model each kind of task prefers, best first. A model is used only when it is also in
// GEMINI_MODELS, and GEMINI_TASK_MODELS overrides single tasks. Order matters: the first configured ASSESSMENT entry is
// the only model that scores CVs, so candidates ranked together are always scored by the same model.
const DefaultTaskModelPreferences = Object.freeze({
  SKILLS: Object.freeze(['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen']),
  ASSESSMENT: Object.freeze(['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash-lite']),
  ADVERT: Object.freeze(['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen']),
  OUTCOME: Object.freeze(['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen']),
  RUBRIC: Object.freeze(['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen']),
  QUESTION_PACK: Object.freeze(['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen']),
  SUMMARY: Object.freeze(['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen']),
});

const ModelIdPattern = /^[a-zA-Z0-9._-]+$/;

// Returns the whole-number setting, or the fallback when it is missing. Throws when it is present but outside
// min..max, because starting with a wrong value only causes confusing problems later.
function ReadWholeNumberSetting(value, fallback, name, min, max) {
  if (value === undefined || value === '') {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(name + ' must be a whole number between ' + min + ' and ' + max + '.');
  }
  return parsed;
}

// Returns an explicit on/off flag. Throws on an unfamiliar value so a typo never exposes a feature.
function ReadBooleanSetting(value, fallback, name) {
  if (value === undefined) return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (normalized === '') return fallback;
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  throw new Error(name + ' must be true or false.');
}

// Returns true only when the value is exactly "true" (any letter case). Unset, empty and every other text, including a
// typo, is false. I use this for a switch that must stay off unless someone clearly turns it on, where a typo should
// leave the feature off instead of stopping the app from starting.
function ReadSwitchOnlyWhenTrue(value) {
  return String(value === undefined ? '' : value).trim().toLowerCase() === 'true';
}

// Returns the word the sign-in artwork spells out: upper case, 1 to 10 letters, digits, spaces or . & ! ? -, so it
// always fits the artwork and is safe to place in the page. Empty gives the fallback; anything else throws.
function ReadArtworkWordSetting(value, fallback, name) {
  const word = String(value === undefined ? '' : value).trim().replace(/\s+/g, ' ').toUpperCase();
  if (word === '') {
    return fallback;
  }
  if (!/^[A-Z0-9 .&!?-]{1,10}$/.test(word)) {
    throw new Error(name + ' must be 1 to 10 characters: letters, digits, spaces or . & ! ? - (for example RASH).');
  }
  return word;
}

// Returns only the origin of a web-address setting (https://name.example.com), or null when empty.
// Why: the request guard compares origins character for character, so a stray slash or path would make a good address fail.
function ReadWebAddressSetting(value, name, requireHttps) {
  if (!value) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch (error) {
    throw new Error(name + ' is not a valid web address.');
  }
  if (requireHttps && parsed.protocol !== 'https:') {
    throw new Error(name + ' must start with https://');
  }
  if (parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new Error(name + ' must be just the address, with nothing after it (for example https://name.trycloudflare.com).');
  }
  return parsed.origin;
}

// Returns { model: ms, default: ms } from "model=ms,default=ms", or undefined when unset. A model entry applies to
// that model; default applies to every model without an entry and replaces the built-in gaps for them.
function ReadPacingSetting(value, name) {
  const text = String(value === undefined ? '' : value).trim();
  if (!text) return undefined;
  const result = {};
  for (const part of text.split(',')) {
    const [key, amount, ...extra] = part.split('=').map((item) => item.trim());
    const milliseconds = Number(amount);
    if (extra.length || !key || (key !== 'default' && !ModelIdPattern.test(key)) || !amount ||
      !Number.isInteger(milliseconds) || milliseconds < 1000 || milliseconds > 600000) {
      throw new Error(name + ' must look like gemini-3.8-flash=15000,default=15000 with each gap between 1000 and 600000 milliseconds.');
    }
    result[key] = milliseconds;
  }
  return Object.freeze(result);
}

// Returns the default task preferences with any "TASK=model,model;TASK=model" overrides applied.
function ReadTaskModelSetting(value, name) {
  const merged = Object.assign({}, DefaultTaskModelPreferences);
  const text = String(value === undefined ? '' : value).trim();
  if (!text) return Object.freeze(merged);
  for (const part of text.split(';').map((item) => item.trim()).filter(Boolean)) {
    const separator = part.indexOf('=');
    const task = separator < 0 ? '' : part.slice(0, separator).trim().toUpperCase();
    const models = separator < 0 ? [] : part.slice(separator + 1).split(',').map((item) => item.trim()).filter(Boolean);
    if (!Object.hasOwn(DefaultTaskModelPreferences, task) || !models.length || models.some((model) => !ModelIdPattern.test(model))) {
      throw new Error(name + ' must look like ASSESSMENT=gemini-4-hydrogen,gemini-3.8-flash;SKILLS=gemini-3.5-flash-lite using these tasks: ' +
        Object.keys(DefaultTaskModelPreferences).join(', ') + '.');
    }
    merged[task] = Object.freeze([...new Set(models)]);
  }
  return Object.freeze(merged);
}

// Collects every setting into one frozen object so the rest of the code never reads process.env, and checks the
// important ones (like the session secret) up front so a bad .env fails at start-up. "source" and "overrides"
// exist only so tests can run without a real .env file.
function LoadEnvironment(source, overrides) {
  const env = source || process.env;

  const port = ReadWholeNumberSetting(env.PORT, 3000, 'PORT', 1, 65535);
  // APP_ORIGIN defaults to localhost so a plain local run needs no setup.
  const appOrigin = ReadWebAddressSetting(env.APP_ORIGIN, 'APP_ORIGIN', false) || 'http://localhost:' + port;
  const tunnelOrigin = ReadWebAddressSetting((env.TUNNEL_ORIGIN || '').trim(), 'TUNNEL_ORIGIN', true);

  const sessionSecret = env.SESSION_SECRET || '';
  if (sessionSecret.length < 32 || sessionSecret.startsWith('replace-with')) {
    throw new Error(
      'SESSION_SECRET in .env must be at least 32 random characters. Generate one with: ' +
      'node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"'
    );
  }

  // "auto" lets the session code decide from the connection (Secure over HTTPS, plain over http). "true" and
  // "false" force it.
  const secureSetting = (env.SESSION_COOKIE_SECURE || 'auto').toLowerCase();
  if (!['auto', 'true', 'false'].includes(secureSetting)) {
    throw new Error('SESSION_COOKIE_SECURE must be auto, true or false.');
  }
  const cookieSecure = secureSetting === 'auto' ? 'auto' : secureSetting === 'true';

  const interviewFeedbackEnabled = ReadBooleanSetting(env.ENABLE_INTERVIEW_FEEDBACK, false, 'ENABLE_INTERVIEW_FEEDBACK');
  // HR may edit the generated skill list by hand only when this is on. Off by default; HR can still regenerate.
  const hrSkillEditEnabled = ReadSwitchOnlyWhenTrue(env.HR_SKILL_EDIT_ENABLED);

  const demoMode = env.DEMO_MODE === 'true';
  const demoSharedPassword = env.DEMO_SHARED_PASSWORD || '';
  if (demoMode && demoSharedPassword.length < 4) {
    throw new Error('DEMO_MODE is true, so DEMO_SHARED_PASSWORD in .env must be at least 4 characters.');
  }

  // Origins a page may be opened from; the request guard accepts a data-changing request only from one of these.
  const allowedOrigins = new Set([appOrigin, 'http://localhost:' + port, 'http://127.0.0.1:' + port]);
  if (tunnelOrigin) {
    allowedOrigins.add(tunnelOrigin);
  }

  const databasePath = env.DATABASE_PATH
    ? path.resolve(ProjectRoot, env.DATABASE_PATH)
    : path.join(ProjectRoot, 'data', 'app.db');

  const aiMode = (env.AI_MODE || 'mock').toLowerCase();
  if (!['live', 'mock'].includes(aiMode)) throw new Error('AI_MODE must be live or mock.');
  // GEMINI_MODELS is the ordered list; the older single GEMINI_MODEL setting still works.
  const configuredGeminiModels = typeof env.GEMINI_MODELS === 'string' && env.GEMINI_MODELS.trim()
    ? env.GEMINI_MODELS.split(',').map((model) => model.trim()).filter(Boolean)
    : env.GEMINI_MODEL
      ? [env.GEMINI_MODEL.trim(), ...DefaultGeminiModels.filter((model) => model !== env.GEMINI_MODEL.trim())]
      : [...DefaultGeminiModels];
  const geminiModels = [...new Set(configuredGeminiModels)];
  if (!geminiModels.length || geminiModels.some((model) => !ModelIdPattern.test(model))) {
    throw new Error('GEMINI_MODELS must be a comma-separated list of valid model IDs.');
  }
  if (geminiModels.length > 10) throw new Error('GEMINI_MODELS can contain no more than 10 model IDs.');
  const geminiApiKey = String(env.GEMINI_API_KEY || '').trim();
  const geminiApiKey2 = String(env.GEMINI_API_KEY_2 || '').trim();
  const geminiApiKeys = [
    ...(geminiApiKey ? [{ id: 'primary', apiKey: geminiApiKey }] : []),
    ...(geminiApiKey2 ? [{ id: 'secondary', apiKey: geminiApiKey2 }] : []),
  ];
  if (aiMode === 'live' && !geminiApiKeys.length) {
    throw new Error('AI_MODE=live requires GEMINI_API_KEY (and optionally GEMINI_API_KEY_2 for outage failover).');
  }
  if (geminiApiKey && geminiApiKey2 && geminiApiKey === geminiApiKey2) {
    throw new Error('GEMINI_API_KEY_2 must be a different API key from GEMINI_API_KEY.');
  }
  const geminiTimeoutMs = ReadWholeNumberSetting(env.GEMINI_TIMEOUT_MS, 30000, 'GEMINI_TIMEOUT_MS', 1000, 120000);
  const geminiMaxModelAttempts = ReadWholeNumberSetting(env.GEMINI_MAX_MODEL_ATTEMPTS, 2, 'GEMINI_MAX_MODEL_ATTEMPTS', 1, 8);
  const geminiMaxTotalModelAttempts = ReadWholeNumberSetting(env.GEMINI_MAX_TOTAL_MODEL_ATTEMPTS, 4, 'GEMINI_MAX_TOTAL_MODEL_ATTEMPTS', 1, 12);
  // Waiting retries are durable and do not occupy a worker, so keep a bounded retry schedule rather than long sleeps.
  const geminiMaxAttempts = ReadWholeNumberSetting(env.GEMINI_MAX_ATTEMPTS, 4, 'GEMINI_MAX_ATTEMPTS', 1, 12);
  const geminiRetryBaseMs = ReadWholeNumberSetting(env.GEMINI_RETRY_BASE_MS, 5000, 'GEMINI_RETRY_BASE_MS', 1000, 600000);
  const geminiRetryMaxMs = ReadWholeNumberSetting(env.GEMINI_RETRY_MAX_MS, 300000, 'GEMINI_RETRY_MAX_MS', 1000, 86400000);
  if (geminiRetryMaxMs < geminiRetryBaseMs) throw new Error('GEMINI_RETRY_MAX_MS must not be smaller than GEMINI_RETRY_BASE_MS.');
  // Limit: the default budget covers one 90 s assessment request plus a second attempt on the standby credential.
  const aiTaskTimeoutMs = ReadWholeNumberSetting(env.AI_TASK_TIMEOUT_MS, 180000, 'AI_TASK_TIMEOUT_MS', 10000, 900000);
  // Unset keeps the conservative free-tier gaps built into GeminiModelSelector.
  const geminiPacingMs = ReadPacingSetting(env.GEMINI_PACING_MS, 'GEMINI_PACING_MS');
  const geminiTaskModelPreferences = ReadTaskModelSetting(env.GEMINI_TASK_MODELS, 'GEMINI_TASK_MODELS');

  const aiWorkerConcurrency = ReadWholeNumberSetting(env.AI_WORKER_CONCURRENCY, 2, 'AI_WORKER_CONCURRENCY', 1, 4);
  // CV reading limits. A PDF over MAX_CV_PAGES, or one that takes longer than the time budget, goes to a person.
  const maxCvPages = ReadWholeNumberSetting(env.MAX_CV_PAGES, 30, 'MAX_CV_PAGES', 1, 300);
  const cvOcrMinPageChars = ReadWholeNumberSetting(env.CV_OCR_MIN_PAGE_CHARS, 20, 'CV_OCR_MIN_PAGE_CHARS', 1, 500);
  const cvExtractionTimeoutMs = ReadWholeNumberSetting(env.CV_EXTRACTION_TIMEOUT_MS, 600000, 'CV_EXTRACTION_TIMEOUT_MS', 10000, 3600000);
  const tesseractLang = (env.TESSERACT_LANG || 'eng').trim();
  // The language list goes to a command line, so only plain language codes joined by + are accepted.
  if (!/^[A-Za-z][A-Za-z0-9_]*(\+[A-Za-z][A-Za-z0-9_]*){0,7}$/.test(tesseractLang)) {
    throw new Error('TESSERACT_LANG must be language codes joined by +, such as eng or eng+sin+tam.');
  }
  // OCR engine. npm (default) needs no installed programs: pages are drawn and read by npm packages, so it works the
  // same on a laptop, on QA machines and on a host such as Railway. native uses pdftoppm and Tesseract programs on the path.
  const ocrEngine = (env.OCR_ENGINE || 'npm').trim().toLowerCase();
  if (!['npm', 'native'].includes(ocrEngine)) throw new Error('OCR_ENGINE must be npm or native.');
  // Optional folder of Tesseract .traineddata(.gz) files for the npm engine. Blank uses the bundled English data.
  const tesseractLangPath = (env.TESSERACT_LANG_PATH || '').trim();
  // Optional local virus scan (ClamAV). Off by default; when on, a file that cannot be scanned goes to a person.
  const malwareScanEnabled = ReadBooleanSetting(env.ENABLE_LOCAL_MALWARE_SCAN, false, 'ENABLE_LOCAL_MALWARE_SCAN');
  const emailMode = (env.EMAIL_MODE || 'ethereal').toLowerCase();
  if (!['ethereal', 'gmail_redirect', 'off'].includes(emailMode)) throw new Error('EMAIL_MODE must be ethereal, gmail_redirect or off.');
  if (emailMode === 'gmail_redirect' && (!env.GMAIL_USER || !env.GMAIL_APP_PASSWORD || !/^.+\+\{username\}@gmail\.com$/i.test(env.GMAIL_REDIRECT_BASE || ''))) {
    throw new Error('Gmail redirect mode needs GMAIL_USER, GMAIL_APP_PASSWORD and GMAIL_REDIRECT_BASE such as name+{username}@gmail.com.');
  }

  const config = Object.assign(
    {
      // Why: only this computer connects directly; the tunnel program runs here and connects locally, so nothing
      // else on the network reaches the app except through it.
      host: env.HOST || '127.0.0.1',
      port,
      appOrigin,
      tunnelOrigin,
      allowedOrigins,
      sessionSecret,
      cookieSecure,
      // The idle time ends a session nobody is using. The maximum ends it however busy it is (see AccessGuards.js).
      sessionIdleMs: ReadWholeNumberSetting(env.SESSION_IDLE_MINUTES, 30, 'SESSION_IDLE_MINUTES', 1, 1440) * 60 * 1000,
      sessionMaxMs: ReadWholeNumberSetting(env.SESSION_MAX_HOURS, 8, 'SESSION_MAX_HOURS', 1, 168) * 60 * 60 * 1000,
      loginArtworkWord: ReadArtworkWordSetting(env.LOGIN_ART_WORD, 'RASH', 'LOGIN_ART_WORD'),
      brand: ReadBrand(env),
      databasePath,
      emailMode,
      aiMode,
      interviewFeedbackEnabled,
      hrSkillEditEnabled,
      geminiApiKey,
      geminiApiKey2,
      geminiApiKeys,
      geminiModels,
      geminiModel: geminiModels[0],
      geminiTimeoutMs,
      geminiPacingMs,
      geminiTaskModelPreferences,
      geminiMaxModelAttempts,
      geminiMaxTotalModelAttempts,
      geminiMaxAttempts,
      geminiRetryBaseMs,
      geminiRetryMaxMs,
      aiTaskTimeoutMs,
      aiWorkerConcurrency,
      maxCvPages,
      cvOcrMinPageChars,
      cvExtractionTimeoutMs,
      tesseractLang,
      ocrEngine,
      tesseractLangPath,
      malwareScanEnabled,
      clamscanPath: env.CLAMSCAN_PATH || 'clamscan',
      pdftoppmPath: env.PDFTOPPM_PATH || 'pdftoppm',
      tesseractPath: env.TESSERACT_PATH || 'tesseract',
      emailFrom: env.EMAIL_FROM || '',
      gmailUser: env.GMAIL_USER || '',
      gmailAppPassword: env.GMAIL_APP_PASSWORD || '',
      gmailRedirectBase: env.GMAIL_REDIRECT_BASE || '',
      verificationTokenMinutes: 60,
      passwordResetMinutes: 30,
      demoMode,
      demoSharedPassword,
      // Rate limits; each counts requests inside its window.
      loginLimit: 10,
      loginWindowMs: 15 * 60 * 1000,
      registerLimit: 10,
      registerWindowMs: 60 * 60 * 1000,
      // Pause after a failed sign-in before answering, which slows down repeated guessing.
      failureDelayMs: 300,
      // Changes to job requisitions and job roles are limited too, in case of a runaway script.
      requestWriteLimit: 60,
      requestWriteWindowMs: 10 * 60 * 1000,
    },
    overrides || {}
  );
  return Object.freeze(config);
}

module.exports = { LoadEnvironment, DefaultGeminiModels, DefaultTaskModelPreferences };
