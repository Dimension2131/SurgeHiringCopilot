'use strict';

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const session = require('express-session');
const { LoadEnvironment } = require('./config/Environment');
const { OpenDatabase } = require('./database/Database');
const { CreateAccountService } = require('./auth/AccountService');
const Logger = require('./util/Logger');
const Middleware = require('./http/Middleware');
const { CreateAuthRouter, SessionCookieName } = require('./http/AuthRoutes');
const { CreateRequestRouter } = require('./http/RequestRoutes');
const { CreateHiringRequestService } = require('./requests/HiringRequestService');
const { CreateInterviewTemplateRouter } = require('./http/InterviewTemplateRoutes');
const { CreateInterviewTemplateService } = require('./interviews/InterviewTemplateService');
const { CreateJobRoleRouter } = require('./http/JobRoleRoutes');
const { CreateJobRoleService } = require('./jobroles/JobRoleService');
const { CanUseRequestsPage } = require('./config/RequestPermissions');
const { CanManageJobRoles } = require('./config/JobRolePermissions');

const PublicDirectory = path.resolve(__dirname, '..', 'public');
const ViewsDirectory = path.resolve(__dirname, '..', 'views');
const NoAccessPage = path.join(ViewsDirectory, 'no-access.html');

// Builds a handler that serves one of the pages that need no sign-in (sign in or sign up). Someone who is
// already signed in has no reason to see those pages, so they are sent straight to the workspace instead.
// Like every page in this app, they live in the views folder and are only served through a route like this,
// so no page can be opened by typing its file name.
function ServePublicPage(fileName) {
  // The handler itself.
  return function PublicPage(req, res) {
    if (req.currentUser) {
      return res.redirect('/app');
    }
    return res.sendFile(path.join(ViewsDirectory, fileName));
  };
}

// Builds the whole Express app: security headers, sessions, the account routes and the pages. It does not
// start listening; that happens in StartApplication. Keeping the two apart lets me build an app without
// opening a port, which is what my local tests do. The hiring request, template and job role services are
// optional so the sign-in part of the app can still be built and checked on its own.
function CreateApp(config, accounts, logger, requestService, templateService, jobRoleService) {
  const app = express();
  app.disable('x-powered-by');
  // I trust exactly one proxy hop (the tunnel program), so req.ip and HTTPS detection reflect the real
  // visitor and not the tunnel.
  app.set('trust proxy', 1);

  // Helmet adds the security headers. The Content-Security-Policy only allows scripts, styles and images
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

  // Static files (CSS and browser scripts) come before the session step, so serving them never creates a session.
  app.use(express.static(PublicDirectory, { index: false, dotfiles: 'ignore' }));
  app.use(Middleware.CreateProxyNotice(config, logger));

  // Sessions are kept in memory, which is fine for a demo; they end when the server restarts.
  // The cookie is HttpOnly (scripts cannot read it), SameSite=Lax and Secure whenever the visit is over HTTPS.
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
  app.use(Middleware.CreateSessionLifetimeGuard(config));
  app.use(Middleware.CreateCurrentUserLoader(accounts));

  app.use(
    '/api/auth',
    Middleware.DisableCaching,
    Middleware.CreateRequestGuard(config),
    express.json({ limit: '4kb', strict: true }),
    CreateAuthRouter({ accounts, config, logger })
  );

  if (templateService) {
    app.use(
      '/api/interview-templates',
      Middleware.DisableCaching,
      CreateInterviewTemplateRouter({ templateService })
    );
  }

  if (jobRoleService) {
    app.use(
      '/api/job-roles',
      Middleware.DisableCaching,
      Middleware.CreateRequestGuard(config),
      express.json({ limit: '4kb', strict: true }),
      CreateJobRoleRouter({ jobRoleService, config })
    );
  }

  if (requestService) {
    app.use(
      '/api/requests',
      Middleware.DisableCaching,
      Middleware.CreateRequestGuard(config),
      express.json({ limit: '16kb', strict: true }),
      CreateRequestRouter({ requestService, config })
    );
  }

  app.get('/', Middleware.DisableCaching, ServePublicPage('index.html'));
  app.get('/register', Middleware.DisableCaching, ServePublicPage('register.html'));
  app.get('/no-access', Middleware.DisableCaching, Middleware.RequireSignedInPage, (req, res) => {
    res.status(403).sendFile(NoAccessPage);
  });
  app.get('/app', Middleware.DisableCaching, Middleware.RequireSignedInPage, (req, res) => {
    res.sendFile(path.join(ViewsDirectory, 'app.html'));
  });

  app.get(
    '/requests',
    Middleware.DisableCaching,
    Middleware.CreateRolePageGuard(CanUseRequestsPage, NoAccessPage),
    (req, res) => res.sendFile(path.join(ViewsDirectory, 'requests.html'))
  );

  app.get(
    '/job-roles',
    Middleware.DisableCaching,
    Middleware.CreateRolePageGuard(CanManageJobRoles, NoAccessPage),
    (req, res) => res.sendFile(path.join(ViewsDirectory, 'job-roles.html'))
  );

  app.use(Middleware.NotFoundHandler);
  app.use(Middleware.CreateErrorHandler(logger));
  return app;
}

// Starts the whole application: loads the settings, opens the database, creates the demo accounts if
// demo mode is on, and begins listening. It also prints the warnings I want to see in the console (demo
// password, tunnel address) and shuts down cleanly when I press Ctrl+C.
async function StartApplication() {
  const config = LoadEnvironment();
  const database = OpenDatabase(config.databasePath);
  if (database.hiringRequests.removedOnUpgrade > 0) {
    Logger.LogWarn('Database upgraded to the Phase 1 workflow: removed ' + database.hiringRequests.removedOnUpgrade +
      ' job requisition(s) that were APPROVED or DECLINED (those statuses no longer exist).');
  }
  const accounts = CreateAccountService(database, config, Logger);
  if (config.demoMode) {
    await accounts.SeedDemoAccounts();
  }

  const requestService = CreateHiringRequestService({
    requestStore: database.hiringRequests,
    templateStore: database.interviewTemplates,
    jobRoleStore: database.jobRoles,
    interviewerStore: database.interviewers,
    logger: Logger,
  });
  const templateService = CreateInterviewTemplateService(database.interviewTemplates);
  const jobRoleService = CreateJobRoleService(database.jobRoles, Logger);
  const app = CreateApp(config, accounts, Logger, requestService, templateService, jobRoleService);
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

  // Stops accepting new connections, closes the database so nothing is left half-written, then exits.
  // It runs when I press Ctrl+C or the system asks the app to stop.
  function ShutDownCleanly() {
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
