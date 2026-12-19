'use strict';

const { Brand } = require('../config/Brand');

const SafeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

// I build the guard that protects every request that changes something (anything other than a plain read,
// like signing in or saving a job requisition). Such a request must come from one of my own addresses and
// carry a custom header that other websites cannot add without my permission. That stops a different site
// from quietly sending requests on a signed-in person's behalf (a cross-site request forgery attack).
function CreateRequestGuard(config) {
  // This is the guard itself: reading pages is always allowed, but anything that changes data is checked.
  return function RequestGuard(req, res, next) {
    if (SafeMethods.has(req.method)) {
      return next();
    }
    const origin = req.get('origin');
    const marker = req.get('x-requested-with');
    if (!origin || !config.allowedOrigins.has(origin) || marker !== Brand.requestMarker) {
      return res.status(403).json({ error: "That request didn't come from this site, so it was blocked." });
    }
    return next();
  };
}

// I build a rate limiter that only lets one visitor make so many requests in a time window. I use it on
// sign-in (to slow down password guessing), on sign-up (to stop floods of junk accounts) and on changes to
// job requisitions and job roles. "skipSuccessful" means only failed requests count, so normal use never
// gets anyone locked out.
function CreateRateLimiter(options) {
  const rateLimit = require('express-rate-limit');
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skipSuccessfulRequests: options.skipSuccessful,
    // This is what the visitor receives once they have gone over the limit.
    handler(req, res) {
      res.status(429).json({ error: options.message });
    },
  });
}

// I build the guard that ends a session once it is older than the absolute maximum (8 hours by default),
// however active the person has been. The idle timeout alone would let a stolen cookie live forever if it
// kept being used, so this puts a hard ceiling on a session's life.
function CreateSessionLifetimeGuard(config) {
  // This is the guard itself: if the session is too old, I replace it with a fresh empty one.
  return function SessionLifetimeGuard(req, res, next) {
    // A session with no usable start time counts as too old: comparing against a missing number gives NaN,
    // and NaN is never "greater than" anything, which would have let such a session live forever.
    const age = Date.now() - Number(req.session && req.session.createdAt);
    if (req.session && req.session.user && !(age <= config.sessionMaxMs)) {
      return req.session.regenerate((error) => next(error));
    }
    return next();
  };
}

// I build the step that works out who is signed in. It re-reads the person from the database on every
// request, so a changed role or a deactivated account takes effect immediately instead of waiting for the
// next sign-in. I store the result on req.currentUser for the later steps to use.
function CreateCurrentUserLoader(accounts) {
  // This is the step itself: no session means nobody is signed in; a session for a missing account is discarded.
  return function CurrentUserLoader(req, res, next) {
    const stored = req.session && req.session.user;
    if (!stored) {
      return next();
    }
    const user = accounts.FindActiveUser(stored.id);
    if (!user) {
      return req.session.regenerate((error) => next(error));
    }
    if ((stored.authVersion || 0) !== (user.authVersion || 0)) return req.session.regenerate((error) => next(error));
    req.currentUser = user;
    return next();
  };
}

// While someone still has a temporary password, I let them only change it or sign out. API calls get a 403
// and page requests are sent to the change-password page.
function RequireOwnPassword(req, res, next) {
  const allowed = ['/change-password', '/api/auth/change-password', '/api/auth/logout', '/api/auth/me'];
  if (!req.currentUser || !req.currentUser.mustChangePassword || allowed.includes(req.path)) {
    return next();
  }
  if (req.path.startsWith('/api/')) {
    return res.status(403).json({ error: 'Change your temporary password first.' });
  }
  return res.redirect('/change-password');
}

// I let a request through only if someone is signed in, otherwise I answer "not signed in" (401). I use it
// on the API routes that need a signed-in person.
function RequireVerifiedCandidate(req, res, next) {
  if (req.currentUser && req.currentUser.role === 'CANDIDATE' && !req.currentUser.emailVerified) return res.status(403).json({ error: 'Please verify your email before applying.', code: 'EMAIL_NOT_VERIFIED' });
  return next();
}

function RequireSignedInApi(req, res, next) {
  if (!req.currentUser) {
    return res.status(401).json({ error: "You're not signed in." });
  }
  return next();
}

// I let a page request through only if someone is signed in, otherwise I send the visitor back to the
// sign-in page. I use it on the pages every signed-in person may open (profile and no access, for example).
function RequireSignedInPage(req, res, next) {
  if (!req.currentUser) {
    return res.redirect('/');
  }
  return next();
}

// I build a guard for a page that only some roles may open. Nobody signed in goes back to the sign-in page.
// Someone signed in with the wrong role gets a "no access" page (status 403) that warns them and returns
// them to their workspace after 3 seconds, so a typed or bookmarked link to a page above their role never
// shows anything. "isAllowed" is a function that takes a role and says yes or no, so the rule itself stays
// in the permissions files, and "noAccessPage" is the file to show when the answer is no.
function CreateRolePageGuard(isAllowed, noAccessPage) {
  // This is the guard itself.
  return function RolePageGuard(req, res, next) {
    if (!req.currentUser) {
      return res.redirect('/');
    }
    if (!isAllowed(req.currentUser.role)) {
      return res.status(403).sendFile(noAccessPage);
    }
    return next();
  };
}

// I tell the browser not to keep a copy of the response. Account details and signed-in pages must not sit
// in the browser's cache, otherwise the Back button could show them to the next person on a shared computer.
function DisableCaching(req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}

// I build a one-time warning for when requests arrive through a proxy or tunnel but TUNNEL_ORIGIN is not
// set in .env. Without it the request guard would block sign-in, and this explains why in the console
// instead of leaving me guessing.
function CreateProxyNotice(config, logger) {
  let warned = false;
  // This is the notice itself: it checks for the headers a tunnel adds, and only warns the first time.
  return function ProxyNotice(req, res, next) {
    if (!warned && !config.tunnelOrigin && (req.get('x-forwarded-for') || req.get('cf-connecting-ip'))) {
      warned = true;
      logger.LogWarn('Requests are arriving through a proxy or tunnel, but TUNNEL_ORIGIN is not set in .env. ' +
        'Sign-in from the tunnel address will be blocked until you set it.');
    }
    next();
  };
}

// I build the safety net for unexpected errors. I log the problem for myself (name and message only, never
// request contents) and send the visitor a short, friendly message with no technical detail they could
// learn from. Known client mistakes, like badly formed JSON, get their own clearer answers.
function CreateErrorHandler(logger) {
  // This is the safety net itself.
  return function ErrorHandler(error, req, res, next) {
    if (res.headersSent) {
      return next(error);
    }
    if (error && error.type === 'entity.parse.failed') {
      return res.status(400).json({ error: "That request couldn't be read. Please try again." });
    }
    if (error && error.type === 'entity.too.large') {
      return res.status(413).json({ error: 'That request was too large.' });
    }
    if (error && error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'Your CV must be 10 MB or smaller.' });
    }
    if (error && error.name === 'MulterError') {
      return res.status(400).json({ error: 'Upload one PDF or DOCX CV only.' });
    }
    logger.LogError('Unhandled error: ' + (error && error.name) + ': ' + (error && error.message));
    return res.status(500).json({ error: 'Something went wrong on our side. Please try again in a moment.' });
  };
}

// I answer any address that no route matched. API addresses get a JSON answer (the page scripts expect
// JSON); everything else gets a plain text answer.
const NotFoundPage = require('node:path').resolve(__dirname, '..', '..', 'views', 'not-found.html');

function NotFoundHandler(req, res) {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: "That address doesn't exist." });
  }
  // A person who typed a wrong address in a browser gets the 404 page; anything else keeps the short plain answer.
  if ((req.method === 'GET' || req.method === 'HEAD') && req.accepts(['html', 'text']) === 'html') {
    return res.status(404).sendFile(NotFoundPage);
  }
  return res.status(404).type('text').send("That page doesn't exist.");
}

module.exports = {
  CreateRequestGuard,
  CreateRateLimiter,
  CreateSessionLifetimeGuard,
  CreateCurrentUserLoader,
  RequireOwnPassword,
  RequireSignedInApi,
  RequireVerifiedCandidate,
  RequireSignedInPage,
  CreateRolePageGuard,
  DisableCaching,
  CreateProxyNotice,
  CreateErrorHandler,
  NotFoundHandler,
};
