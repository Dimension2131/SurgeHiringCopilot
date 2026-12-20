'use strict';

const { Brand } = require('./config/Brand');
const { CreateBrandedViews, ApplyBrandTokens } = require('./http/BrandedViews');

const fs = require('fs');
const path = require('path');
const { CreateStaffAccountService } = require('./accounts/StaffAccountService');
const { CreateStaffAccountRouter } = require('./http/StaffAccountRoutes');
const express = require('express');
const helmet = require('helmet');
const session = require('express-session');
const { LoadEnvironment } = require('./config/AppSettings');
const { OpenDatabase } = require('./database/Database');
const { CreateAccountService } = require('./auth/AccountService');
const { CreateEmailService } = require('./email/EmailService');
const Logger = require('./util/Logger');
const AccessGuards = require('./http/AccessGuards');
const { CreateAuthRouter, SessionCookieName } = require('./http/AuthRoutes');
const { CreateRequestRouter } = require('./http/RequestRoutes');
const { CreateVacancyRouter } = require('./http/VacancyRoutes');
const { CreateVacancyService } = require('./vacancies/VacancyService');
const { CreateApplicationService } = require('./applications/ApplicationService');
const { CreateApplicationRetentionService } = require('./applications/ApplicationRetentionService');
const { CreateApplicationUpload } = require('./applications/ApplicationUpload');
const { CreateProfileService } = require('./profiles/ProfileService');
const { CreateCandidateAccountService } = require('./profiles/CandidateAccountService');
const { CreateProfilePhotoUpload } = require('./profiles/ProfilePhotoUpload');
const { CreateProfileRouter } = require('./http/ProfileRoutes');
const { CreateApplicationRouter } = require('./http/ApplicationRoutes');
const { CreateHiringRequestService } = require('./requests/HiringRequestService');
const { CreateGeminiClient } = require('./ai/GeminiClient');
const { CreateSkillJobQueue } = require('./ai/SkillJobQueue');
const { CreateOcrRunner } = require('./applications/OcrRunner');
const { CreateNpmOcrRunner } = require('./applications/NpmOcrRunner');
const { RenderPdfPage } = require('./applications/PdfPageRenderer');
const { CreateCvDocumentProcessor } = require('./applications/CvDocumentProcessor');
const { CreateCvSecurityScanner } = require('./applications/CvSecurityScanner');
const { CreateMalwareScanner } = require('./applications/MalwareScanner');
const { CreateInterviewTemplateRouter } = require('./http/InterviewTemplateRoutes');
const { CreateInterviewTemplateService } = require('./interviews/InterviewTemplateService');
const { CreateJobRoleRouter } = require('./http/JobRoleRoutes');
const { CreateJobRoleService } = require('./jobroles/JobRoleService');
const { CanOpenRequestsPage } = require('./config/RequestPermissions');
const { CanManageJobRoles } = require('./config/JobRolePermissions');
const { CanViewScreening } = require('./config/ScreeningPermissions');
const { CreateScreeningRouter } = require('./http/ScreeningRoutes');
const { CreateScreeningService } = require('./applications/ScreeningService');
const { CreateManualReviewService } = require('./applications/ManualReviewService');
const { CreateRejectedInterviewRelease } = require('./interviews/RejectedInterviewRelease');
const { CreateRejectionService, CanDecideRejections } = require('./applications/RejectionService');
const { CreateManagerCoverService } = require('./applications/ManagerCoverService');
const { CreateRejectionRouter } = require('./http/RejectionRoutes');
const { CreateInterviewBookingService } = require('./interviews/InterviewBookingService');
const { CreateInterviewBookingRouter } = require('./http/InterviewBookingRoutes');
const { CreateInterviewScoreService } = require('./interviews/InterviewScoreService');
const { CreateInterviewScoreRouter } = require('./http/InterviewScoreRoutes');
const { CreateHiringDecisionService } = require('./interviews/HiringDecisionService');
const { CreateHiringDecisionRouter } = require('./http/HiringDecisionRoutes');
const { CreatePhaseProgressService } = require('./interviews/PhaseProgressService');
const { CreatePhaseCompletionRouter } = require('./http/PhaseCompletionRoutes');
const { CreateOutcomeMessageService } = require('./outcomes/OutcomeMessageService');
const { CreateVacancyClosureService } = require('./outcomes/VacancyClosureService');
const { CreateFixedRejectionSender } = require('./outcomes/FixedRejectionSender');
const { CreateOutcomeMessageRouter } = require('./http/OutcomeMessageRoutes');
const { CreateOutcomeTemplateService } = require('./outcomes/OutcomeTemplateService');
const { CreateOutcomeTemplateRouter } = require('./http/OutcomeTemplateRoutes');
const { CreateQuestionPackRouter } = require('./http/QuestionPackRoutes');
const { CreateQuestionPackService } = require('./interviews/QuestionPackService');
const { CreateInterviewSummaryRouter } = require('./http/InterviewSummaryRoutes');
const { CreateInterviewSummaryService } = require('./interviews/InterviewSummaryService');
const { CreateMessageService } = require('./messages/MessageService');
const { CreateCalendarInviteService } = require('./interviews/CalendarInviteService');
const { CreateMessageRouter } = require('./http/MessageRoutes');
const { CreateProgressService } = require('./progress/ProgressService');
const { CreateProgressRouter } = require('./http/ProgressRoutes');
const { CanOpenInterviewsPage } = require('./config/InterviewPermissions');
const { CreateSqliteSessionStore } = require('./http/SqliteSessionStore');
const { CreateHolidayService, FormatCompanyDate } = require('./holidays/HolidayService');
const { ListNextWorkingDates } = require('./interviews/InterviewerSuggestion');
const { CreateHolidayRouter } = require('./http/HolidayRoutes');
const { CanManageHolidays } = require('./config/HolidayRules');
const { CreateAvailabilityRouter } = require('./http/AvailabilityRoutes');
const { CreateAvailabilityService } = require('./availability/AvailabilityService');
const { CanManageOwnAvailability } = require('./config/AvailabilityRules');

const PublicDirectory = path.resolve(__dirname, '..', 'public');
const ViewsDirectory = path.resolve(__dirname, '..', 'views');
const NoAccessPage = path.join(ViewsDirectory, 'no-access.html');

// I build a handler that serves one of the pages that need no sign-in (sign in or sign up). Someone who is
// already signed in has no reason to see those pages, so I send them straight to the workspace instead.
// Like every page in this app, they live in the views folder and are only served through a route like this,
// so no page can be opened by typing its file name.
function ServePublicPage(fileName) {
  // This is the handler itself.
  return function PublicPage(req, res) {
    if (req.currentUser) {
      return res.redirect('/app');
    }
    return res.sendFile(path.join(ViewsDirectory, fileName));
  };
}

// The sign-in and sign-up pages spell a word in their artwork, and that word comes from LOGIN_ART_WORD in the .env file.
// The page holds a placeholder for it, and I swap the real word in each time I serve the page, so changing
// the word only needs a restart (not an edit to any file) and there is no flash of the wrong word. The word
// was already checked in AppSettings, but I escape it anyway so it can never break out of the attribute.
function ServeArtworkPage(config, fileName) {
  const escaped = config.loginArtworkWord.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  return async function LoginPage(req, res) {
    if (req.currentUser) {
      return res.redirect('/app');
    }
    const html = await fs.promises.readFile(path.join(ViewsDirectory, fileName), 'utf8');
    return res.type('html').send(ApplyBrandTokens(html.replace('__LOGIN_ART_WORD__', escaped), config.brand || Brand));
  };
}

// I build the whole Express app: security headers, sessions, the API routes and the pages. I do not start
// listening here; that happens in StartApplication. Keeping the two apart lets me build an app without
// opening a port, which is what my local tests do. The job requisition, template, job role and staff
// account services are optional so the sign-in part of the app can still be built and checked on its own.
function CreateApp(config, accounts, logger, requestService, templateService, jobRoleService, staffAccounts, emailService, vacancyService, applicationService, uploadCv, options) {
  const app = express();
  app.disable('x-powered-by');
  // I trust exactly one proxy hop (the tunnel program), so req.ip and HTTPS detection reflect the real
  // visitor and not the tunnel.
  app.set('trust proxy', 1);

  // I use Helmet for the security headers. The Content-Security-Policy only allows scripts, styles and images
  // from this site itself, which is why the pages contain no inline scripts or styles.
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
        objectSrc: ["'none'"],
      },
    },
    referrerPolicy: { policy: 'no-referrer' },
  }));

  // I serve static files (CSS and browser scripts) before the session step, so serving them never creates a session.
  app.use(express.static(PublicDirectory, { index: false, dotfiles: 'ignore' }));
  app.use(CreateBrandedViews(ViewsDirectory, config.brand || Brand));
  app.use(AccessGuards.CreateProxyNotice(config, logger));

  // Sessions live in the SQLite database when a store is passed in (the real server does), so restarting the
  // server (including "node --watch" restarts) no longer signs everyone out. Without a store, for example in
  // a quick test, express-session falls back to its in-memory store. The cookie is HttpOnly (scripts cannot
  // read it), SameSite=Lax and Secure whenever the visit is over HTTPS.
  app.use(session({
    name: SessionCookieName,
    secret: config.sessionSecret,
    store: (options && options.sessionStore) || undefined,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.cookieSecure,
      maxAge: config.sessionIdleMs,
    },
  }));
  app.use(AccessGuards.CreateSessionLifetimeGuard(config));
  app.use(AccessGuards.CreateCurrentUserLoader(accounts));
  // I put this before every route, so a temporary password cannot be used for anything else.
  app.use(AccessGuards.RequireOwnPassword);

  // I mount each API under its own address with caching switched off. Where a route changes data the request
  // guard goes in front of it, and the body size limits are small because none of these forms send much.
  app.use(
    '/api/auth',
    AccessGuards.DisableCaching,
    AccessGuards.CreateRequestGuard(config),
    express.json({ limit: '4kb', strict: true }),
    CreateAuthRouter({ accounts, config, logger, emailService, profileService: options && options.profileService,
      candidateAccountService: options && options.candidateAccountService })
  );

  // I mount the signed-in person's own profile only when a profile service is passed in.
  if (options && options.profileService) {
    app.use('/api/profile', AccessGuards.DisableCaching, AccessGuards.CreateRequestGuard(config), express.json({ limit: '4kb', strict: true }),
      CreateProfileRouter({ profileService: options.profileService, receivePhoto: options.receivePhoto }));
  }

  if (templateService) {
    app.use(
      '/api/interview-templates',
      AccessGuards.DisableCaching,
      CreateInterviewTemplateRouter({ templateService })
    );
  }

  if (jobRoleService) {
    app.use(
      '/api/job-roles',
      AccessGuards.DisableCaching,
      AccessGuards.CreateRequestGuard(config),
      express.json({ limit: '4kb', strict: true }),
      CreateJobRoleRouter({ jobRoleService, config })
    );
  }

  if (requestService) {
    app.use(
      '/api/requests',
      AccessGuards.DisableCaching,
      AccessGuards.CreateRequestGuard(config),
      express.json({ limit: '16kb', strict: true }),
      CreateRequestRouter({ requestService, config })
    );
  }

  if (vacancyService) {
    app.use('/api/vacancies', AccessGuards.DisableCaching, AccessGuards.CreateRequestGuard(config), express.json({ limit: '128kb', strict: true }), CreateVacancyRouter({ vacancyService, applicationService, uploadCv }));
  }

  if (applicationService) {
    app.use('/api/applications', AccessGuards.DisableCaching, CreateApplicationRouter({ applicationService }));
  }

  // I mount the HR screening list and its shortlist and reveal actions only when a screening service is passed in.
  if (options && options.screeningService) {
    app.use('/api/screening', AccessGuards.DisableCaching, AccessGuards.CreateRequestGuard(config), express.json({ limit: '16kb', strict: true }), CreateScreeningRouter({ screeningService: options.screeningService, managerCoverService: options.managerCoverService, manualReviewService: options.manualReviewService }));
  }

  if (options && options.rejectionService) {
    app.use('/api/rejections', AccessGuards.DisableCaching, AccessGuards.CreateRequestGuard(config), express.json({ limit: '16kb', strict: true }), CreateRejectionRouter({ rejectionService: options.rejectionService }));
  }

  // I mount the signed-in person's own messages only when a message service is passed in.
  if (options && options.messageService) {
    app.use('/api/messages', AccessGuards.DisableCaching, CreateMessageRouter({ messageService: options.messageService }));
  }

  // I mount interview booking only when a booking service is passed in.
  if (options && options.bookingService) {
    app.use('/api/interviews', AccessGuards.DisableCaching, AccessGuards.CreateRequestGuard(config), express.json({ limit: '4kb', strict: true }), CreateInterviewBookingRouter({ bookingService: options.bookingService }));
  }

  // I mount interview scoring only when a score service is passed in. The limit is larger than elsewhere, because
  // a note of 1000 characters can take up to four bytes per character.
  if (config.interviewFeedbackEnabled !== false && options && options.scoreService) {
    app.use('/api/interview-scores', AccessGuards.DisableCaching, AccessGuards.CreateRequestGuard(config), express.json({ limit: '8kb', strict: true }), CreateInterviewScoreRouter({ scoreService: options.scoreService }));
  }

  // I mount the marking of unscored interview phases only when a progress service is passed in.
  if (options && options.progressService) {
    app.use('/api/phase-completions', AccessGuards.DisableCaching, AccessGuards.CreateRequestGuard(config), express.json({ limit: '4kb', strict: true }), CreatePhaseCompletionRouter({ progressService: options.progressService }));
  }

  // I mount the hiring manager's final decision only when a decision service is passed in.
  if (config.interviewFeedbackEnabled !== false && options && options.decisionService) {
    app.use('/api/final-decisions', AccessGuards.DisableCaching, AccessGuards.CreateRequestGuard(config), express.json({ limit: '4kb', strict: true }), CreateHiringDecisionRouter({ decisionService: options.decisionService }));
  }

  // I mount HR's outcome messages only when an outcome service is passed in.
  if (options && options.outcomeService) {
    app.use('/api/outcome-messages', AccessGuards.DisableCaching, AccessGuards.CreateRequestGuard(config), express.json({ limit: '16kb', strict: true }), CreateOutcomeMessageRouter({ outcomeService: options.outcomeService }));
  }

  // I mount HR's saved outcome message templates only when a template service is passed in.
  if (options && options.outcomeTemplateService) {
    app.use('/api/outcome-templates', AccessGuards.DisableCaching, AccessGuards.CreateRequestGuard(config), express.json({ limit: '16kb', strict: true }), CreateOutcomeTemplateRouter({ templateService: options.outcomeTemplateService }));
  }

  // I mount the question pack only when a pack service is passed in.
  if (options && options.packService) {
    app.use('/api/question-packs', AccessGuards.DisableCaching, AccessGuards.CreateRequestGuard(config), express.json({ limit: '32kb', strict: true }), CreateQuestionPackRouter({ packService: options.packService }));
  }

  // I mount HR's AI interview summaries only when a summary service is passed in.
  if (config.interviewFeedbackEnabled !== false && options && options.summaryService) {
    app.use('/api/interview-summaries', AccessGuards.DisableCaching, AccessGuards.CreateRequestGuard(config), express.json({ limit: '4kb', strict: true }), CreateInterviewSummaryRouter({ summaryService: options.summaryService }));
  }

  // I mount read-only AI progress only when a progress engine is passed in.
  if (options && options.operationProgressService) {
    app.use('/api/progress', AccessGuards.DisableCaching, CreateProgressRouter({ progressService: options.operationProgressService }));
  }

  if (options && options.holidayService) {
    app.use('/api/holidays', AccessGuards.DisableCaching, AccessGuards.CreateRequestGuard(config), express.json({ limit: '4kb', strict: true }), CreateHolidayRouter({ holidayService: options.holidayService, config }));
  }

  // I mount each person's own busy time only when an availability service is passed in.
  if (options && options.availabilityService) {
    app.use('/api/availability', AccessGuards.DisableCaching, AccessGuards.CreateRequestGuard(config), express.json({ limit: '4kb', strict: true }), CreateAvailabilityRouter({ availabilityService: options.availabilityService, config }));
  }

  if (staffAccounts) {
    app.use('/api/users', AccessGuards.DisableCaching, AccessGuards.CreateRequestGuard(config),
      express.json({ limit: '4kb', strict: true }), CreateStaffAccountRouter({ staffAccounts, logger }));
  }
  // These pages are for particular roles or for anyone who is signed in; the page guards check on every visit.
  app.get('/accounts', AccessGuards.DisableCaching, AccessGuards.CreateRolePageGuard((role) => role === 'IT_ADMIN', NoAccessPage),
    (req, res) => res.sendFile(path.join(ViewsDirectory, 'accounts.html')));
  app.get('/change-password', AccessGuards.DisableCaching, AccessGuards.RequireSignedInPage,
    (req, res) => (req.currentUser.mustChangePassword
      ? res.sendFile(path.join(ViewsDirectory, 'change-password.html'))
      : res.redirect('/profile')));
  app.get('/profile', AccessGuards.DisableCaching, AccessGuards.RequireSignedInPage,
    (req, res) => res.sendFile(path.join(ViewsDirectory, 'profile.html')));

  // The link in an email change message opens this page. Opening it changes nothing.
  app.get('/confirm-email', AccessGuards.DisableCaching, (req, res) => res.sendFile(path.join(ViewsDirectory, 'confirm-email.html')));

  // These pages are open to anyone (sign in and sign up), or to anyone signed in (no access and home).
  app.get('/', AccessGuards.DisableCaching, ServeArtworkPage(config, 'index.html'));
  app.get('/register', AccessGuards.DisableCaching, ServeArtworkPage(config, 'register.html'));
  app.get('/vacancies', AccessGuards.DisableCaching, (req, res) => res.sendFile(path.join(ViewsDirectory, 'vacancies.html')));
  app.get('/applications', AccessGuards.DisableCaching, AccessGuards.CreateRolePageGuard((role) => role === 'CANDIDATE', NoAccessPage),
    (req, res) => res.sendFile(path.join(ViewsDirectory, 'applications.html')));
  app.get('/forgot-password', AccessGuards.DisableCaching, (req, res) => res.sendFile(path.join(ViewsDirectory, 'forgot-password.html')));
  app.get('/reset-password', AccessGuards.DisableCaching, (req, res) => res.sendFile(path.join(ViewsDirectory, 'reset-password.html')));
  app.get('/no-access', AccessGuards.DisableCaching, AccessGuards.RequireSignedInPage, (req, res) => {
    res.status(403).sendFile(NoAccessPage);
  });
  app.get('/app', AccessGuards.DisableCaching, AccessGuards.RequireSignedInPage, (req, res) => {
    res.sendFile(path.join(ViewsDirectory, 'home.html'));
  });

  // These pages go only to the roles that may use them.
  app.get(
    '/requests',
    AccessGuards.DisableCaching,
    AccessGuards.CreateRolePageGuard(CanOpenRequestsPage, NoAccessPage),
    (req, res) => res.sendFile(path.join(ViewsDirectory, 'requests.html'))
  );

  app.get('/interviews', AccessGuards.DisableCaching, AccessGuards.CreateRolePageGuard(CanOpenInterviewsPage, NoAccessPage),
    (req, res) => res.sendFile(path.join(ViewsDirectory, 'interviews.html')));

  app.get('/rejections', AccessGuards.DisableCaching, AccessGuards.CreateRolePageGuard(CanDecideRejections, NoAccessPage),
    (req, res) => res.sendFile(path.join(ViewsDirectory, 'rejections.html')));

  app.get('/outcomes', AccessGuards.DisableCaching, AccessGuards.CreateRolePageGuard(CanViewScreening, NoAccessPage),
    (req, res) => res.sendFile(path.join(ViewsDirectory, 'outcomes.html')));

  app.get(
    '/screening',
    AccessGuards.DisableCaching,
    AccessGuards.CreateRolePageGuard(CanViewScreening, NoAccessPage),
    (req, res) => res.sendFile(path.join(ViewsDirectory, 'screening.html'))
  );

  app.get(
    '/job-roles',
    AccessGuards.DisableCaching,
    AccessGuards.CreateRolePageGuard(CanManageJobRoles, NoAccessPage),
    (req, res) => res.sendFile(path.join(ViewsDirectory, 'job-roles.html'))
  );

  app.get('/holidays', AccessGuards.DisableCaching, AccessGuards.CreateRolePageGuard(CanManageHolidays, NoAccessPage),
    (req, res) => res.sendFile(path.join(ViewsDirectory, 'holidays.html')));

  app.get('/availability', AccessGuards.DisableCaching, AccessGuards.CreateRolePageGuard(CanManageOwnAvailability, NoAccessPage),
    (req, res) => res.sendFile(path.join(ViewsDirectory, 'availability.html')));

  // These two come last: first any address nothing matched, then the safety net for unexpected errors.
  app.use(AccessGuards.NotFoundHandler);
  app.use(AccessGuards.CreateErrorHandler(logger));
  return app;
}

// I start the whole application: I load the settings, open the database, create the demo accounts if demo
// mode is on, and begin listening. I also print the warnings I want to see in the console (demo password,
// tunnel address) and shut down cleanly when I press Ctrl+C.
async function StartApplication() {
  const config = LoadEnvironment();
  if (!config.hrSkillEditEnabled) {
    Logger.LogInfo('Manual skill editing is off (HR_SKILL_EDIT_ENABLED is not true). HR can still generate and regenerate skills.');
  }
  if (!config.interviewFeedbackEnabled) {
    Logger.LogInfo('Interview feedback is disabled (ENABLE_INTERVIEW_FEEDBACK=false). Interview scheduling and phase progression remain available.');
  }
  const database = OpenDatabase(config.databasePath);
  if (database.hiringRequests.removedOnUpgrade > 0) {
    Logger.LogWarn('Database upgraded to the current workflow: removed ' + database.hiringRequests.removedOnUpgrade +
      ' job requisition(s) that were APPROVED or DECLINED (those statuses no longer exist).');
  }
  const accounts = CreateAccountService(database, config, Logger);
  const sessionStore = CreateSqliteSessionStore(session, database.sessions, { fallbackTtlMs: config.sessionIdleMs });
  const emailService = CreateEmailService(config, Logger);
  if (config.demoMode) {
    await accounts.SeedDemoAccounts();
  }

  const retentionService = CreateApplicationRetentionService({
    applicationStore: database.applications,
    uploadDirectory: path.join(path.dirname(config.databasePath), 'uploads', 'applications'),
    questionPackStore: database.questionPacks,
    summaryStore: database.interviewSummaries,
    logger: Logger,
  });
  await retentionService.PurgeExpired().catch((error) => Logger.LogWarn('CV retention could not complete at startup: ' + error.message));
  const retentionTimer = setInterval(() => {
    retentionService.PurgeExpired().catch((error) => Logger.LogWarn('CV retention could not complete: ' + error.message));
  }, 24 * 60 * 60 * 1000);
  retentionTimer.unref();

  // The client persists model cooldowns and health in SQLite, and logs counts only (never prompts or CV text).
  const geminiClient = CreateGeminiClient(config, undefined, { modelHealthStore: database.modelHealth, logger: Logger });
  // These services are both created before their callers and injected into workflows that enqueue durable AI jobs.
  const progressService = CreatePhaseProgressService({ progressStore: database.phaseCompletions, scoreStore: database.interviewScores, vacancyStore: database.vacancies, logger: Logger, interviewFeedbackEnabled: config.interviewFeedbackEnabled });
  // Recovery runs before the worker starts, so no operation is shown as running after a restart.
  const operationProgressService = CreateProgressService({ progressStore: database.progress, logger: Logger, queueStateResolver: database.GetProgressBackingState });
  const interrupted = operationProgressService.RecoverInterrupted();
  if (interrupted) Logger.LogWarn(interrupted + ' interrupted AI operation(s) were returned to the queue.');
  const reconciled = operationProgressService.ReconcileQueueState(database.GetProgressBackingState);
  if (reconciled.checked) Logger.LogInfo('Progress startup reconciliation checked ' + reconciled.checked + ' operation(s): ' +
    reconciled.queued + ' queued, ' + reconciled.waitingForRetry + ' waiting for retry, ' + reconciled.completed +
    ' completed, ' + reconciled.manualReview + ' manual review, ' + reconciled.failed + ' failed, ' + reconciled.unavailable + ' unavailable.');
  operationProgressService.StartHeartbeat();
  const summaryService = config.interviewFeedbackEnabled
    ? CreateInterviewSummaryService({ summaryStore: database.interviewSummaries, progressService, scoreStore: database.interviewScores, vacancyStore: database.vacancies, onDraftQueued: () => skillQueue.Wake(), operationProgressService, logger: Logger })
    : null;
  // When interview feedback is disabled, the summary queue is not claimed. Existing drafts remain stored and can be
  // processed later by turning the feature flag back on.
  // The npm engine is the default: it needs nothing installed beyond npm install. OCR_ENGINE=native keeps the old programs.
  const ocrRunner = config.ocrEngine === 'native'
    ? CreateOcrRunner({ pdftoppmPath: config.pdftoppmPath, tesseractPath: config.tesseractPath, language: config.tesseractLang })
    : CreateNpmOcrRunner({ language: config.tesseractLang, languagePath: config.tesseractLangPath || undefined });
  const cvProcessor = CreateCvDocumentProcessor({ settings: { maxPages: config.maxCvPages, minimumPageCharacters: config.cvOcrMinPageChars, timeoutMs: config.cvExtractionTimeoutMs }, ocr: ocrRunner,
    security: CreateCvSecurityScanner({ ocr: ocrRunner, malware: CreateMalwareScanner({ enabled: config.malwareScanEnabled, path: config.clamscanPath }) }) });
  // I say at start-up whether scanned CVs can be read, so a missing tool or language is found now and not by a candidate.
  ocrRunner.GetStatus().then((status) => {
    if (status.ready) Logger.LogInfo('OCR is ready for scanned CVs (languages: ' + status.language + '; page rotation detection ' + (status.hasOrientationData ? 'on' : 'off, osd data missing') + ').');
    else Logger.LogWarn('OCR is NOT ready, so scanned CVs will go to manual review. ' + (status.engine === 'npm' ? 'Page renderer (@napi-rs/canvas) ' : 'pdftoppm ') + (status.hasPdftoppm ? 'found' : 'MISSING') + ', ' + (status.engine === 'npm' ? 'tesseract.js ' : 'Tesseract ') + (status.hasTesseract ? 'found' : 'MISSING') +
      (status.missingLanguages.length ? ', missing language data: ' + status.missingLanguages.join(', ') : '') + '.');
  }).catch(() => { });
  const skillQueue = CreateSkillJobQueue({ aiStore: database.ai, requestStore: database.hiringRequests, vacancyStore: database.vacancies, applicationStore: database.applications, outcomeStore: database.outcomeMessages, questionPackStore: database.questionPacks, summaryStore: config.interviewFeedbackEnabled ? database.interviewSummaries : null, summaryService, geminiClient, logger: Logger,
    jobSchedule: database.jobSchedule, cvExtractionStore: database.cvExtractions, cvProcessor, operationProgressService, retryPolicy: { maxAttempts: config.geminiMaxAttempts, baseMs: config.geminiRetryBaseMs, maxMs: config.geminiRetryMaxMs, concurrency: config.aiWorkerConcurrency } });
  skillQueue.Start();
  const requestService = CreateHiringRequestService({
    requestStore: database.hiringRequests,
    templateStore: database.interviewTemplates,
    jobRoleStore: database.jobRoles,
    interviewerStore: database.interviewers,
    hiringManagerStore: database.hiringManagers,
    aiStore: database.ai,
    skillQueue,
    logger: Logger,
    hrSkillEditEnabled: config.hrSkillEditEnabled,
    // The closing service is built further down; this runs only when a requisition is withdrawn, long after start-up.
    onWithdrawn: (requestId) => vacancyClosure.HandleWithdrawnVacancy(requestId),
  });
  const vacancyService = CreateVacancyService({ requestStore: database.hiringRequests, vacancyStore: database.vacancies, aiStore: database.ai, templateStore: database.interviewTemplates, queue: skillQueue, logger: Logger, operationProgressService });
  const applicationService = CreateApplicationService({ applicationStore: database.applications, vacancyStore: database.vacancies, applicationQueue: skillQueue, logger: Logger, decisionStore: database.hiringDecisions, outcomeStore: database.outcomeMessages, operationProgressService });
  const uploadCv = CreateApplicationUpload(config);
  const profilePhotoUpload = CreateProfilePhotoUpload(config);
  const profileService = CreateProfileService({ profileStore: database.staffProfiles, leaveStore: database.leave, photoDirectory: profilePhotoUpload.photoDirectory, logger: Logger });
  const candidateAccountService = CreateCandidateAccountService({ database, emailService, config, logger: Logger });
  const screeningService = CreateScreeningService({ applicationStore: database.applications, vacancyStore: database.vacancies, emailService, emailMode: config.emailMode, onAssessmentQueueWake: () => skillQueue.Wake(), getAiDiagnostics: () => skillQueue.GetDiagnostics() });
  const managerCoverService = CreateManagerCoverService({ requestStore: database.hiringRequests });
  const manualReviewService = CreateManualReviewService({ store: database.manualReviews, vacancyStore: database.vacancies, extractionStore: database.cvExtractions, pdftoppmPath: config.pdftoppmPath, maxPages: config.maxCvPages,
    renderer: config.ocrEngine === 'native' ? null : async (filePath, page) => (await RenderPdfPage({ filePath, pageNumber: page, longestSidePixels: 1600 })).png });
  const holidayService = CreateHolidayService({ holidayStore: database.holidays, logger: Logger });
  // In demo mode I fill staff calendars with made-up busy time for the next 60 working days.
  if (config.demoMode) {
    const todayDate = FormatCompanyDate(new Date());
    database.busyBlocks.SeedBusyBlocksIfNone(todayDate, ListNextWorkingDates(todayDate, 60, holidayService));
  }
  // In demo mode I give one senior interviewer a few days of leave, so suggestions have someone to skip.
  const demoInterviewerOnLeave = config.demoMode ? database.FindByUsername('tharushi.fernando') : null;
  if (demoInterviewerOnLeave) {
    database.leave.SeedLeaveIfEmpty(demoInterviewerOnLeave.id, ListNextWorkingDates(FormatCompanyDate(new Date()), 5, holidayService));
  }
  const messageService = CreateMessageService({ messageStore: database.messages, emailService, logger: Logger });
  const rejectionSender = CreateFixedRejectionSender({ outcomeStore: database.outcomeMessages, messageService });
  const calendarService = CreateCalendarInviteService({ inviteStore: database.calendarInvites, bookingStore: database.interviewBookings, messageService });
  const interviewRelease = CreateRejectedInterviewRelease({ bookingStore: database.interviewBookings, messageService, logger: Logger, calendarService });
  const rejectionService = CreateRejectionService({ applicationStore: database.applications, screeningService, sendRejection: rejectionSender.SendFixedRejection,
    releaseInterviews: interviewRelease.CancelUpcomingInterviews });
  rejectionSender.SendStrandedHeldRejections();
  const bookingService = CreateInterviewBookingService({ bookingStore: database.interviewBookings, progressService, interviewerStore: database.interviewers, leaveStore: database.leave, busyStore: database.busyBlocks, holidayService, logger: Logger, messageService, calendarService,
    findHeldApplicationIds: (candidateId) => database.outcomeMessages.ListHeldOutcomeApplicationIds(candidateId) });
  const availabilityService = CreateAvailabilityService({ busyStore: database.busyBlocks, bookingStore: database.interviewBookings, staffStore: database.staffProfiles, holidayService });
  const scoreService = config.interviewFeedbackEnabled
    ? CreateInterviewScoreService({ scoreStore: database.interviewScores, vacancyStore: database.vacancies, logger: Logger })
    : null;
  const decisionService = config.interviewFeedbackEnabled
    ? CreateHiringDecisionService({ decisionStore: database.hiringDecisions, progressService, scoreStore: database.interviewScores, vacancyStore: database.vacancies, logger: Logger,
      outcomeStore: database.outcomeMessages, onOutcomeQueued: skillQueue.Wake, operationProgressService })
    : null;
  const vacancyClosure = CreateVacancyClosureService({ decisionStore: database.hiringDecisions, requestStore: database.hiringRequests, bookingStore: database.interviewBookings, outcomeStore: database.outcomeMessages, logger: Logger, onOutcomeQueued: skillQueue.Wake, rejectionSender, calendarService });
  const outcomeService = CreateOutcomeMessageService({ outcomeStore: database.outcomeMessages, messageService, logger: Logger, onOutcomeQueued: skillQueue.Wake, vacancyClosure, operationProgressService });
  const outcomeTemplateService = CreateOutcomeTemplateService({ templateStore: database.outcomeTemplates, logger: Logger });
  const packService = CreateQuestionPackService({ questionStore: database.questionPacks, logger: Logger, onDraftQueued: skillQueue.Wake, operationProgressService });
  const templateService = CreateInterviewTemplateService(database.interviewTemplates);
  const jobRoleService = CreateJobRoleService(database.jobRoles, Logger);
  const app = CreateApp(config, accounts, Logger, requestService, templateService, jobRoleService, CreateStaffAccountService(database), emailService, vacancyService, applicationService, uploadCv, { sessionStore, screeningService, manualReviewService, rejectionService, managerCoverService, holidayService, availabilityService, bookingService, messageService, scoreService, progressService, decisionService, outcomeService, outcomeTemplateService, packService, summaryService, profileService, receivePhoto: profilePhotoUpload.receivePhoto, candidateAccountService, operationProgressService });
  const server = app.listen(config.port, config.host);
  server.on('listening', () => {
    Logger.LogInfo(Brand.fullName + ' is running at http://localhost:' + config.port);
    Logger.LogInfo('AI mode: ' + config.aiMode.toUpperCase() + (config.aiMode === 'mock'
      ? ' (synthetic responses; Gemini is not contacted).'
      : ' (live Gemini requests enabled).'));
    const configuredGeminiCredentialCount = Array.isArray(config.geminiApiKeys) ? config.geminiApiKeys.length : (config.geminiApiKey ? 1 : 0);
    Logger.LogInfo('AI provider: Gemini; configured credential slots: ' + configuredGeminiCredentialCount +
      ' (key values hidden); secondary credential is used for transient outage recovery only, not HTTP 429 quota rotation; worker concurrency: ' +
      config.aiWorkerConcurrency + '; maximum models per credential: ' + config.geminiMaxModelAttempts +
      '; maximum total model requests per task attempt: ' + config.geminiMaxTotalModelAttempts + '.');
    Logger.LogInfo('Database file: ' + config.databasePath);
    if (config.demoMode) {
      Logger.LogWarn('DEMO MODE is on: the demo accounts share one password. Use made-up data only.');
    }
    if (config.tunnelOrigin) {
      Logger.LogWarn('TUNNEL_ORIGIN is set (' + config.tunnelOrigin + '). If the tunnel is running, this app is public.');
      if (config.demoMode) {
        Logger.LogWarn('Anyone who finds the tunnel address could guess the shared demo password. Stop the tunnel when you are not testing.');
      }
    }
  });
  server.on('error', (error) => {
    Logger.LogError('Could not start the server: ' + error.message +
      (error.code === 'EADDRINUSE' ? ' (port ' + config.port + ' is already in use; is the app already running?)' : ''));
    process.exit(1);
  });

  // I stop accepting new connections, let any running AI job finish its current step, close the database so
  // nothing is left half-written, then exit. This runs when I press Ctrl+C, when "node --watch" restarts the
  // app, or when the system asks the app to stop. A running AI call can take up to the Gemini timeout, so I
  // give the whole shutdown ten seconds and then leave anyway; the stores put any interrupted job back in the
  // queue the next time the database opens, so nothing is lost by leaving early.
  let isShuttingDown = false;
  async function ShutDownCleanly() {
    if (isShuttingDown) return;
    isShuttingDown = true;
    const forceExit = setTimeout(() => {
      Logger.LogWarn('Shutdown took longer than 10 seconds, so I am leaving now. Any interrupted AI job is put back in the queue when the database next opens.');
      process.exit(1);
    }, 10000);
    forceExit.unref();
    clearInterval(retentionTimer);
    operationProgressService.Stop();
    sessionStore.Close();
    const serverClosed = new Promise((resolve) => server.close(resolve));
    server.closeIdleConnections();
    await skillQueue.Stop();
    if (typeof ocrRunner.Close === 'function') await ocrRunner.Close();
    await serverClosed;
    database.Close();
    process.exit(0);
  }
  process.on('SIGINT', ShutDownCleanly);
  process.on('SIGTERM', ShutDownCleanly);
}

if (require.main === module) {
  StartApplication().catch((error) => {
    Logger.LogError('Startup failed: ' + error.message);
    process.exit(1);
  });
}

module.exports = { CreateApp };
