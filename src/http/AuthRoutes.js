'use strict';

const express = require('express');
const { RoleLabels } = require('../config/Roles');
const { NormalizeUsername, IsLoginPassword, ValidateRegistration } = require('../util/InputValidation');
const { CreateRateLimiter, RequireSignedInApi } = require('./Middleware');
const { CanCreateRequests, CanReviewRequests, CanUseRequestsPage } = require('../config/RequestPermissions');
const { CanManageJobRoles } = require('../config/JobRolePermissions');

const SessionCookieName = 'surge.sid';

// The one message shown whenever a sign-in does not work, whether the username does not exist, the password
// is wrong, or the details are in a shape that could never be valid. Using the same words for every failure
// means the answer never reveals which part was wrong, and the sign-in page shows exactly this text, so the
// wording only has to be changed here.
const SignInFailedMessage = "Username OR password is Incorrect. Please check them and try again.";

// Hides most of a username before it goes into the log: it keeps the first two characters and replaces the
// rest with stars. A failed sign-in is logged so I can spot someone guessing, but people sometimes type their
// password into the username box by mistake, and a password must never end up in a log file.
function MaskUsername(username) {
  return username.slice(0, 2) + '*'.repeat(Math.max(username.length - 2, 1));
}

// Waits for the given number of milliseconds. After a failed sign-in I pause briefly before answering,
// which slows down anyone trying passwords one after another without bothering a person who just made a typo.
function PauseForMilliseconds(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

// Replaces the visitor's session with a brand-new one (new id). express-session works with callbacks,
// so I wrap it in a promise to use it with await. I do this at sign-in so an id someone planted
// beforehand can never become a signed-in session (that attack is called session fixation).
function RegenerateSession(req) {
  return new Promise((resolve, reject) => req.session.regenerate((error) => (error ? reject(error) : resolve())));
}

// Saves the session to the store right now and waits until it is done, so the sign-in is fully recorded
// before I tell the browser it worked and it jumps to /app.
function SaveSession(req) {
  return new Promise((resolve, reject) => req.session.save((error) => (error ? reject(error) : resolve())));
}

// Deletes the session from the store, which is what actually signs the person out on the server side.
function DestroySession(req) {
  return new Promise((resolve, reject) => req.session.destroy((error) => (error ? reject(error) : resolve())));
}

// Picks out only the details that are safe and useful to send to the browser (name, username, role, the
// friendly role label, and which parts of the app the person may use). Building it by hand means I can
// never accidentally send a password hash. The "abilities" only decide which buttons and links the page
// shows; the server checks the real permission again on every request.
function ToPublicUserDetails(user) {
  return {
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    roleLabel: RoleLabels[user.role],
    abilities: {
      viewRequests: CanUseRequestsPage(user.role),
      createRequests: CanCreateRequests(user.role),
      reviewRequests: CanReviewRequests(user.role),
      manageJobRoles: CanManageJobRoles(user.role),
    },
  };
}

// Builds the router that holds the four account routes (sign in, who am I, sign out, sign up), all under
// /api/auth. Keeping them together in one router means the server file only has to mount it once.
function CreateAuthRouter({ accounts, config, logger }) {
  const router = express.Router();

  // Only failed sign-in attempts count towards this limit, so normal use is never affected.
  const loginLimiter = CreateRateLimiter({
    windowMs: config.loginWindowMs,
    limit: config.loginLimit,
    skipSuccessful: true,
    message: 'Too many unsuccessful attempts. Please wait a few minutes before trying again.',
  });
  const registerLimiter = CreateRateLimiter({
    windowMs: config.registerWindowMs,
    limit: config.registerLimit,
    skipSuccessful: false,
    message: 'Too many accounts have been created from this connection. Please try again later.',
  });

  // Signs someone in. It checks the shape of the input, checks the password, starts a fresh session and
  // answers with the person's details. A wrong username and a wrong password give exactly the same answer,
  // so the response never reveals which usernames exist.
  router.post('/login', loginLimiter, async (req, res) => {
    const body = req.body || {};
    const username = NormalizeUsername(body.username);
    if (!username || !IsLoginPassword(body.password)) {
      return res.status(400).json({ error: SignInFailedMessage });
    }

    const user = await accounts.Authenticate(username, body.password);
    if (!user) {
      logger.LogWarn('Sign-in failed for "' + MaskUsername(username) + '" from ' + req.ip);
      await PauseForMilliseconds(config.failureDelayMs);
      return res.status(401).json({ error: SignInFailedMessage });
    }

    await RegenerateSession(req);
    req.session.user = { id: user.id };
    req.session.createdAt = Date.now();
    await SaveSession(req);

    logger.LogInfo('Signed in "' + user.username + '" as ' + user.role + ' from ' + req.ip);
    return res.json({ user: ToPublicUserDetails(user), redirect: '/app' });
  });

  // Tells the browser who is signed in right now. The workspace page calls this when it loads so it can
  // show the person's name and role, and it sends them back to sign-in if the session has ended.
  router.get('/me', RequireSignedInApi, (req, res) => {
    res.json({ user: ToPublicUserDetails(req.currentUser) });
  });

  // Signs the person out by destroying their session on the server and removing the cookie from the browser.
  router.post('/logout', async (req, res) => {
    await DestroySession(req);
    res.clearCookie(SessionCookieName, { path: '/', httpOnly: true, sameSite: 'lax' });
    res.json({ ok: true });
  });

  // Creates a candidate account from the public sign-up page. It validates everything again on the server,
  // refuses a username that is already taken, and can only ever create the candidate role.
  router.post('/register', registerLimiter, async (req, res) => {
    const result = ValidateRegistration(req.body || {});
    if (!result.ok) {
      return res.status(400).json({ error: 'Please check the details and try again.', fields: result.errors });
    }
    const created = await accounts.RegisterCandidate(result.values);
    if (!created.ok) {
      return res.status(409).json({
        error: 'Someone already has that username. Please pick another one.',
        fields: { username: 'Someone already has that username. Please pick another one.' },
      });
    }
    logger.LogInfo('New candidate account "' + result.values.username + '" from ' + req.ip);
    return res.status(201).json({ ok: true, redirect: '/?registered=1' });
  });

  return router;
}

module.exports = { CreateAuthRouter, SessionCookieName };
