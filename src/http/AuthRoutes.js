'use strict';

const express = require('express');
const { RoleLabels } = require('../config/Roles');
const { NormalizeUsername, IsLoginPassword, ValidateRegistration } = require('../util/InputValidation');
const { CreateRateLimiter, RequireSignedInApi } = require('./AccessGuards');
const { CanCreateRequests, CanReviewRequests, CanOpenRequestsPage } = require('../config/RequestPermissions');
const { CanManageJobRoles } = require('../config/JobRolePermissions');

const SessionCookieName = 'surge.sid';

// This is the one message I show whenever a sign-in does not work, whether the username does not exist, the
// password is wrong, or the details are in a shape that could never be valid. Using the same words for
// every failure means the answer never reveals which part was wrong. The sign-in page shows the text the
// server sends, so the wording only has to be changed here.
const SignInFailedMessage = "Username OR password is Incorrect. Please check them and try again.";

// I hide most of a username before it goes into the log: I keep the first two characters and replace the
// rest with stars. I log a failed sign-in so I can spot someone guessing, but people sometimes type their
// password into the username box by mistake, and a password must never end up in a log file.
function MaskUsername(username) {
  return username.slice(0, 2) + '*'.repeat(Math.max(username.length - 2, 1));
}

// I wait for the given number of milliseconds. After a failed sign-in I pause briefly before answering,
// which slows down anyone trying passwords one after another without bothering a person who just made a typo.
function PauseForMilliseconds(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

// I replace the visitor's session with a brand-new one (new id). express-session works with callbacks, so I
// wrap it in a promise to use it with await. I do this at sign-in so an id someone planted beforehand can
// never become a signed-in session (that attack is called session fixation).
function RegenerateSession(req) {
  return new Promise((resolve, reject) => req.session.regenerate((error) => (error ? reject(error) : resolve())));
}

// I save the session to the store right now and wait until it is done, so the sign-in is fully recorded
// before I tell the browser it worked and it jumps to /app.
function SaveSession(req) {
  return new Promise((resolve, reject) => req.session.save((error) => (error ? reject(error) : resolve())));
}

// I delete the session from the store, which is what actually signs the person out on the server side.
function DestroySession(req) {
  return new Promise((resolve, reject) => req.session.destroy((error) => (error ? reject(error) : resolve())));
}

// I pick out only the details that are safe and useful to send to the browser (name, username, email, role,
// the friendly role label, and which parts of the app the person may use). Building it by hand means I can
// never accidentally send a password hash. The "abilities" only decide which buttons and links the page
// shows; the server checks the real permission again on every request.
function ToPublicUserDetails(user) {
  return {
    username: user.username,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    roleLabel: RoleLabels[user.role],
    abilities: {
      viewRequests: CanOpenRequestsPage(user.role),
      createRequests: CanCreateRequests(user.role),
      reviewRequests: CanReviewRequests(user.role),
      manageJobRoles: CanManageJobRoles(user.role),
      manageAccounts: user.role === 'IT_ADMIN',
    },
  };
}

// I build the router that holds the account routes (sign in, who am I, sign out, change password and sign
// up), all under /api/auth. Keeping them together in one router means the server file only has to mount it once.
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

  // I sign someone in. I check the shape of the input, check the password, start a fresh session and answer
  // with the person's details. A wrong username and a wrong password give exactly the same answer, so the
  // response never reveals which usernames exist.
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

  // I tell the browser who is signed in right now. The pages call this when they load so they can show the
  // person's name and role, and they send them back to sign-in if the session has ended.
  router.get('/me', RequireSignedInApi, (req, res) => {
    res.json({ user: ToPublicUserDetails(req.currentUser) });
  });

  // I sign the person out by destroying their session on the server and removing the cookie from the browser.
  router.post('/logout', async (req, res) => {
    await DestroySession(req);
    res.clearCookie(SessionCookieName, { path: '/', httpOnly: true, sameSite: 'lax' });
    res.json({ ok: true });
  });

  // I let a signed-in person change their own password. Wrong guesses count against the sign-in limit.
  router.post('/change-password', RequireSignedInApi, loginLimiter, async (req, res) => {
    const body = req.body || {};
    const result = await accounts.ChangePassword(req.currentUser, body.current, body.next);
    if (!result.ok) {
      return res.status(400).json({ error: result.error });
    }
    return res.json({ ok: true });
  });

  // I create a candidate account from the public sign-up page. I validate everything again on the server,
  // refuse a username that is already taken, and can only ever create the candidate role.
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
