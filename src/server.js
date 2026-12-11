'use strict';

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
const { CreateApplicationRouter } = require('./http/ApplicationRoutes');
const { CreateHiringRequestService } = require('./requests/HiringRequestService');
const { CreateGeminiClient } = require('./ai/GeminiClient');
const { CreateSkillJobQueue } = require('./ai/SkillJobQueue');
const { CreateInterviewTemplateRouter } = require('./http/InterviewTemplateRoutes');
const { CreateInterviewTemplateService } = require('./interviews/InterviewTemplateService');
const { CreateJobRoleRouter } = require('./http/JobRoleRoutes');
const { CreateJobRoleService } = require('./jobroles/JobRoleService');
const { CanOpenRequestsPage } = require('./config/RequestPermissions');
const { CanManageJobRoles } = require('./config/JobRolePermissions');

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

// I build the whole Express app: security headers, sessions, the API routes and the pages. I do not start
// listening here; that happens in StartApplication. Keeping the two apart lets me build an app without
// opening a port, which is what my local tests do. The job requisition, template, job role and staff
// account services are optional so the sign-in part of the app can still be built and checked on its own.
function CreateApp(config, accounts, logger, requestService, templateService, jobRoleService, staffAccounts, emailService, vacancyService, applicationService, uploadCv) {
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
  app.use(AccessGuards.CreateProxyNotice(config, logger));

  // I keep sessions in memory, which is fine for a demo; they end when the server restarts. The cookie is
  // HttpOnly (scripts cannot read it), SameSite=Lax and Secure whenever the visit is over HTTPS.
  app.use(session({
    name: SessionCookieName,
    secret: config.sessionSecret,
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
    CreateAuthRouter({ accounts, config, logger, emailService })
  );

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

  // These pages are open to anyone (sign in and sign up), or to anyone signed in (no access and home).
  app.get('/', AccessGuards.DisableCaching, ServePublicPage('index.html'));
  app.get('/register', AccessGuards.DisableCaching, ServePublicPage('register.html'));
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

  app.get(
    '/job-roles',
    AccessGuards.DisableCaching,
    AccessGuards.CreateRolePageGuard(CanManageJobRoles, NoAccessPage),
    (req, res) => res.sendFile(path.join(ViewsDirectory, 'job-roles.html'))
  );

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
  const database = OpenDatabase(config.databasePath);
  if (database.hiringRequests.removedOnUpgrade > 0) {
    Logger.LogWarn('Database upgraded to the Phase 1 workflow: removed ' + database.hiringRequests.removedOnUpgrade +
      ' job requisition(s) that were APPROVED or DECLINED (those statuses no longer exist).');
  }
  const accounts = CreateAccountService(database, config, Logger);
  const emailService = CreateEmailService(config, Logger);
  if (config.demoMode) {
    await accounts.SeedDemoAccounts();
  }

  const retentionService = CreateApplicationRetentionService({
    applicationStore: database.applications,
    uploadDirectory: path.join(path.dirname(config.databasePath), 'uploads', 'applications'),
    logger: Logger,
  });
  await retentionService.PurgeExpired().catch((error) => Logger.LogWarn('CV retention could not complete at startup: ' + error.message));
  const retentionTimer = setInterval(() => {
    retentionService.PurgeExpired().catch((error) => Logger.LogWarn('CV retention could not complete: ' + error.message));
  }, 24 * 60 * 60 * 1000);
  retentionTimer.unref();

  const geminiClient = CreateGeminiClient(config);
  const skillQueue = CreateSkillJobQueue({ aiStore: database.ai, requestStore: database.hiringRequests, vacancyStore: database.vacancies, applicationStore: database.applications, geminiClient, logger: Logger });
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
  });
  const vacancyService = CreateVacancyService({ requestStore: database.hiringRequests, vacancyStore: database.vacancies, aiStore: database.ai, queue: skillQueue, logger: Logger });
  const applicationService = CreateApplicationService({ applicationStore: database.applications, vacancyStore: database.vacancies, applicationQueue: skillQueue, logger: Logger });
  const uploadCv = CreateApplicationUpload(config);
  const templateService = CreateInterviewTemplateService(database.interviewTemplates);
  const jobRoleService = CreateJobRoleService(database.jobRoles, Logger);
  const app = CreateApp(config, accounts, Logger, requestService, templateService, jobRoleService, CreateStaffAccountService(database), emailService, vacancyService, applicationService, uploadCv);
  const server = app.listen(config.port, config.host);
  server.on('listening', () => {
    Logger.LogInfo('Surge Hiring Copilot is running at http://localhost:' + config.port);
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

  // I stop accepting new connections, close the database so nothing is left half-written, then exit. This
  // runs when I press Ctrl+C or the system asks the app to stop.
  async function ShutDownCleanly() {
    clearInterval(retentionTimer);
    await skillQueue.Stop();
    server.close(() => {
      database.Close();
      process.exit(0);
    });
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
