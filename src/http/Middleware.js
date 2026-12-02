'use strict';

const rateLimit = require('express-rate-limit');

const SafeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

// Builds the guard that protects every request which changes something (sign in, sign up, sign out).
// Such a request must come from one of our own addresses and carry a custom header that other websites
// cannot add without our permission. That stops a different site from quietly sending requests on a
// signed-in person's behalf (a cross-site request forgery attack).
function CreateRequestGuard(config) {
  // The guard itself: reading pages is always allowed, but anything that changes data is checked.
  return function RequestGuard(req, res, next) {
    if (SafeMethods.has(req.method)) {
      return next();
    }
    const origin = req.get('origin');
    const marker = req.get('x-requested-with');
    if (!origin || !config.allowedOrigins.has(origin) || marker !== 'SurgeApp') {
      return res.status(403).json({ error: "That request didn't come from this site, so it was blocked." });
    }
    return next();
  };
}

// Builds a rate limiter that only lets one visitor make so many requests in a time window. I use it on
// sign-in (to slow down password guessing) and on sign-up (to stop floods of junk accounts).
// "skipSuccessful" means only failed requests count, so normal use never gets anyone locked out.
function CreateRateLimiter(options) {
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skipSuccessfulRequests: options.skipSuccessful,
    // What the visitor receives once they have gone over the limit.
    handler(req, res) {
      res.status(429).json({ error: options.message });
    },
  });
}

// Builds the guard that ends a session once it is older than the absolute maximum (8 hours by default),
// however active the person has been. The idle timeout alone would let a stolen cookie live forever if
// it kept being used, so this puts a hard ceiling on a session's life.
function CreateSessionLifetimeGuard(config) {
  // The guard itself: if the session is too old, it is replaced with a fresh empty one.
  return function SessionLifetimeGuard(req, res, next) {
    if (req.session && req.session.user && Date.now() - req.session.createdAt > config.sessionMaxMs) {
      return req.session.regenerate((error) => next(error));
    }
    return next();
  };
}

// Builds the step that works out who is signed in. It re-reads the person from the database on every
// request, so a changed role or a deactivated account takes effect immediately instead of waiting for
// the next sign-in. The result is stored on req.currentUser for the later steps to use.
function CreateCurrentUserLoader(accounts) {
  // The step itself: no session means nobody is signed in; a session for a missing account is discarded.
  return function CurrentUserLoader(req, res, next) {
    const stored = req.session && req.session.user;
    if (!stored) {
      return next();
    }
    const user = accounts.FindActiveUser(stored.id);
    if (!user) {
      return req.session.regenerate((error) => next(error));
    }
    req.currentUser = user;
    return next();
  };
}

// Lets a request through only if someone is signed in, otherwise answers "not signed in" (401).
// It protects the API routes that return account details.
function RequireSignedInApi(req, res, next) {
  if (!req.currentUser) {
    return res.status(401).json({ error: "You're not signed in." });
  }
  return next();
}

// Lets a page request through only if someone is signed in, otherwise sends the visitor back to the
// sign-in page. It protects the /app page.
function RequireSignedInPage(req, res, next) {
  if (!req.currentUser) {
    return res.redirect('/');
  }
  return next();
}

// Builds a guard for a page that only some roles may open. Nobody signed in goes back to the sign-in page.
// Someone signed in with the wrong role gets a "no access" page (status 403) that warns them and returns
// them to their workspace after 3 seconds, so a typed or bookmarked link to a page above their role never
// shows anything. "isAllowed" is a function that takes a role and says yes or no, so the rule itself stays in
// the permissions file, and "noAccessPage" is the file to show when the answer is no.
function CreateRolePageGuard(isAllowed, noAccessPage) {
  // The guard itself.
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

// Tells the browser not to keep a copy of the response. Account details and the signed-in page must not
// sit in the browser's cache, otherwise the Back button could show them to the next person on a shared computer.
function DisableCaching(req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}

// Builds a one-time warning for when requests arrive through a proxy or tunnel but TUNNEL_ORIGIN is not
// set in .env. Without it the sign-in would be blocked by the request guard, and this explains why
// in the console instead of leaving me guessing.
function CreateProxyNotice(config, logger) {
  let warned = false;
  // The notice itself: it checks for the headers a tunnel adds, and only warns the first time.
  return function ProxyNotice(req, res, next) {
    if (!warned && !config.tunnelOrigin && (req.get('x-forwarded-for') || req.get('cf-connecting-ip'))) {
      warned = true;
      logger.LogWarn('Requests are arriving through a proxy or tunnel, but TUNNEL_ORIGIN is not set in .env. ' +
        'Sign-in from the tunnel address will be blocked until you set it.');
    }
    next();
  };
}

// Builds the safety net for unexpected errors. It logs the problem for me (name and message only, never
// request contents) and sends the visitor a short, friendly message with no technical detail they could
// learn from. Known client mistakes, like badly formed JSON, get their own clearer answers.
function CreateErrorHandler(logger) {
  // The safety net itself.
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
    logger.LogError('Unhandled error: ' + (error && error.name) + ': ' + (error && error.message));
    return res.status(500).json({ error: 'Something went wrong on our side. Please try again in a moment.' });
  };
}

// Answers any address that no route matched. API addresses get a JSON answer (the page scripts expect
// JSON); everything else gets a plain text answer.
function NotFoundHandler(req, res) {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: "That address doesn't exist." });
  }
  return res.status(404).type('text').send("That page doesn't exist.");
}

module.exports = {
  CreateRequestGuard,
  CreateRateLimiter,
  CreateSessionLifetimeGuard,
  CreateCurrentUserLoader,
  RequireSignedInApi,
  RequireSignedInPage,
  CreateRolePageGuard,
  DisableCaching,
  CreateProxyNotice,
  CreateErrorHandler,
  NotFoundHandler,
};
