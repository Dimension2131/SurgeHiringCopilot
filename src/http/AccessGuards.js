'use strict';

const { Brand } = require('../config/Brand');

const SafeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

function CreateRequestGuard(config) {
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

function CreateRateLimiter(options) {
  const rateLimit = require('express-rate-limit');
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skipSuccessfulRequests: options.skipSuccessful,
    handler(req, res) {
      res.status(429).json({ error: options.message });
    },
  });
}

function CreateSessionLifetimeGuard(config) {
  return function SessionLifetimeGuard(req, res, next) {
    const age = Date.now() - Number(req.session && req.session.createdAt);
    if (req.session && req.session.user && !(age <= config.sessionMaxMs)) {
      return req.session.regenerate((error) => next(error));
    }
    return next();
  };
}

function CreateCurrentUserLoader(accounts) {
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

function RequireSignedInPage(req, res, next) {
  if (!req.currentUser) {
    return res.redirect('/');
  }
  return next();
}

function CreateRolePageGuard(isAllowed, noAccessPage) {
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

function DisableCaching(req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}

function CreateProxyNotice(config, logger) {
  let warned = false;
  return function ProxyNotice(req, res, next) {
    if (!warned && !config.tunnelOrigin && (req.get('x-forwarded-for') || req.get('cf-connecting-ip'))) {
      warned = true;
      logger.LogWarn('Requests are arriving through a proxy or tunnel, but TUNNEL_ORIGIN is not set in .env. ' +
        'Sign-in from the tunnel address will be blocked until you set it.');
    }
    next();
  };
}

function CreateErrorHandler(logger) {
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

const NotFoundPage = require('node:path').resolve(__dirname, '..', '..', 'views', 'not-found.html');

function NotFoundHandler(req, res) {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: "That address doesn't exist." });
  }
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
