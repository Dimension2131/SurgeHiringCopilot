'use strict';

const path = require('path');

const ProjectRoot = path.resolve(__dirname, '..', '..');

// I keep the supported Gemini choices in priority order, so live mode works safely with one API key.
const DefaultGeminiModels = Object.freeze([
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-4-hydrogen',
]);

// I read a setting that should be a whole number, like PORT. If it is missing I use the fallback. If it
// is there but is not a sensible number I stop with a clear message, because starting up with a wrong
// value would only cause confusing problems later.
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

// I read an explicit on/off feature flag. Unlike optional settings, a typo is an error so a feature is never
// accidentally exposed because someone wrote an unfamiliar value.
function ReadBooleanSetting(value, fallback, name) {
  if (value === undefined) return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (normalized === '') return fallback;
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  throw new Error(name + ' must be true or false.');
}

// I read the word that the sign-in artwork spells out. Empty means the default, RASH. I make it upper case and
// accept only a short run of letters, digits, spaces and a few simple marks, so it always fits the artwork
// and can be placed in the page without any risk. A bad value stops start-up with a clear message.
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

// I read a setting that should be a web address, like the tunnel address, and return only its "origin"
// (https://name.example.com). I need that exact form because the request guard compares origins
// character for character, so a stray slash or path would make a good address fail.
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

// I gather every setting the app needs into one frozen object, so the rest of the code never touches
// process.env directly. I check the important ones (like the session secret) up front, so a bad .env
// fails immediately with a helpful message instead of failing halfway through a sign-in. "source" and
// "overrides" exist only so my tests can run without a real .env file.
function LoadEnvironment(source, overrides) {
  const env = source || process.env;

  const port = ReadWholeNumberSetting(env.PORT, 3000, 'PORT', 1, 65535);
  // If APP_ORIGIN is not set I fall back to localhost, so a plain local run needs no extra setup.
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

  const demoMode = env.DEMO_MODE === 'true';
  const demoSharedPassword = env.DEMO_SHARED_PASSWORD || '';
  if (demoMode && demoSharedPassword.length < 4) {
    throw new Error('DEMO_MODE is true, so DEMO_SHARED_PASSWORD in .env must be at least 4 characters.');
  }

  // These are the addresses one of my pages can be opened from. The request guard only accepts a request
  // that changes data (anything other than a plain read) when it comes from one of these.
  const allowedOrigins = new Set([appOrigin, 'http://localhost:' + port, 'http://127.0.0.1:' + port]);
  if (tunnelOrigin) {
    allowedOrigins.add(tunnelOrigin);
  }

  const databasePath = env.DATABASE_PATH
    ? path.resolve(ProjectRoot, env.DATABASE_PATH)
    : path.join(ProjectRoot, 'data', 'app.db');

  const aiMode = (env.AI_MODE || 'mock').toLowerCase();
  if (!['live', 'mock'].includes(aiMode)) throw new Error('AI_MODE must be live or mock.');
  // I prefer an explicit ordered list, but I keep the old single-model setting working for existing .env files.
  const configuredGeminiModels = typeof env.GEMINI_MODELS === 'string' && env.GEMINI_MODELS.trim()
    ? env.GEMINI_MODELS.split(',').map((model) => model.trim()).filter(Boolean)
    : env.GEMINI_MODEL
      ? [env.GEMINI_MODEL.trim(), ...DefaultGeminiModels.filter((model) => model !== env.GEMINI_MODEL.trim())]
      : [...DefaultGeminiModels];
  const geminiModels = [...new Set(configuredGeminiModels)];
  if (!geminiModels.length || geminiModels.some((model) => !/^[a-zA-Z0-9._-]+$/.test(model))) {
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
  const aiTaskTimeoutMs = ReadWholeNumberSetting(env.AI_TASK_TIMEOUT_MS, 120000, 'AI_TASK_TIMEOUT_MS', 10000, 900000);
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
      // I only let this computer connect directly. The tunnel program runs here and connects locally, so
      // nothing else on the network can reach the app without going through it.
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
      databasePath,
      emailMode,
      aiMode,
      interviewFeedbackEnabled,
      geminiApiKey,
      geminiApiKey2,
      geminiApiKeys,
      geminiModels,
      geminiModel: geminiModels[0],
      geminiTimeoutMs,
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
      // I keep the rate limits here so I can tune them in one place. Each limit counts requests inside its window.
      loginLimit: 10,
      loginWindowMs: 15 * 60 * 1000,
      registerLimit: 10,
      registerWindowMs: 60 * 60 * 1000,
      // After a failed sign-in I pause this long before answering, which slows down repeated guessing.
      failureDelayMs: 300,
      // Changes to job requisitions and job roles are limited too, in case of a runaway script.
      requestWriteLimit: 60,
      requestWriteWindowMs: 10 * 60 * 1000,
    },
    overrides || {}
  );
  return Object.freeze(config);
}

module.exports = { LoadEnvironment, DefaultGeminiModels };
