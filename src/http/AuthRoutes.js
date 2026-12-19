'use strict';

const { Brand } = require('../config/Brand');
const { BuildActionEmail } = require('../email/EmailTemplates');

const express = require('express');
const { RoleLabels } = require('../config/Roles');
const { NormalizeUsername, IsLoginPassword, ValidateRegistration } = require('../util/InputValidation');
const { CreateRateLimiter, RequireSignedInApi } = require('./AccessGuards');
const { CanCreateRequests, CanReviewRequests, CanOpenRequestsPage } = require('../config/RequestPermissions');
const { CanManageJobRoles } = require('../config/JobRolePermissions');
const { CanViewScreening } = require('../config/ScreeningPermissions');
const { CanManageHolidays } = require('../config/HolidayRules');
const { CanManageOwnAvailability } = require('../config/AvailabilityRules');
const { CanBookInterviews, CanRespondToInterviews, CanCompleteInterviewPhases } = require('../config/InterviewPermissions');

const SessionCookieName = Brand.sessionCookieName;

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
function ToPublicUserDetails(user, config) {
  return {
    username: user.username,
    email: user.email,
    emailVerified: Boolean(user.emailVerified),
    displayName: user.displayName,
    role: user.role,
    roleLabel: RoleLabels[user.role],
    abilities: {
      viewRequests: CanOpenRequestsPage(user.role),
      createRequests: CanCreateRequests(user.role),
      reviewRequests: CanReviewRequests(user.role),
      manageJobRoles: CanManageJobRoles(user.role),
      viewScreening: CanViewScreening(user.role),
      manageAccounts: user.role === 'IT_ADMIN',
      manageHolidays: CanManageHolidays(user.role),
      manageOwnAvailability: CanManageOwnAvailability(user.role),
      bookInterviews: CanBookInterviews(user.role),
      respondToInterviews: CanRespondToInterviews(user.role),
      completeInterviewPhases: CanCompleteInterviewPhases(user.role),
      interviewFeedbackEnabled: !config || config.interviewFeedbackEnabled !== false,
    },
  };
}

// I escape a candidate's display name before placing it in an HTML email.
function EscapeHtml(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\"', '&quot;').replaceAll("'", '&#39;');
}

// I send a service answer without the internal fields.
function SendAccountResult(res, result) {
  const { ok, status, ...payload } = result;
  return res.status(status).json(payload);
}

// I add the routes for a candidate changing their name or email. The service decides who may; wrong passwords
// count against the same limit as wrong sign-ins.
function AddCandidateAccountRoutes(router, { candidateAccountService, loginLimiter }) {
  // Asking for an email change sends mail, so it has the same hourly limit as a password reset request.
  const emailChangeLimiter = CreateRateLimiter({ windowMs: 60 * 60 * 1000, limit: 5, message: 'Too many email change requests. Please try again later.' });
  const confirmLimiter = CreateRateLimiter({ windowMs: 15 * 60 * 1000, limit: 10, message: 'Too many attempts. Please wait before trying again.' });

  router.get('/account-changes', RequireSignedInApi, (req, res) => res.json({ pendingEmail: candidateAccountService.FindPendingEmail(req.currentUser) }));

  router.post('/change-name', RequireSignedInApi, loginLimiter, async (req, res) =>
    SendAccountResult(res, await candidateAccountService.ChangeName(req.currentUser, req.body || {})));

  router.post('/change-email', RequireSignedInApi, emailChangeLimiter, loginLimiter, async (req, res) =>
    SendAccountResult(res, await candidateAccountService.RequestEmailChange(req.currentUser, req.body || {})));

  // This one works signed out, because the link may be opened on another device.
  router.post('/confirm-email-change', confirmLimiter, async (req, res) => {
    const result = await candidateAccountService.ConfirmEmailChange((req.body || {}).token);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    // Other sessions are now signed out. I keep this one only if it belongs to the same person.
    if (req.currentUser && req.currentUser.id === result.userId) req.session.user.authVersion = result.authVersion;
    return res.json({ ok: true });
  });
}

// I build the router that holds the account routes (sign in, who am I, sign out, change password, sign up and
// a candidate's name and email changes), all under /api/auth. Keeping them together in one router means the server file only has to mount it once.
function CreateAuthRouter({ accounts, config, logger, emailService, profileService, candidateAccountService }) {
  const router = express.Router();
  const mailer = emailService || { Send: async () => ({ sent: false }) };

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
    req.session.user = { id: user.id, authVersion: user.authVersion || 0 };
    req.session.createdAt = Date.now();
    await SaveSession(req);

    logger.LogInfo('Signed in "' + user.username + '" as ' + user.role + ' from ' + req.ip);
    return res.json({ user: ToPublicUserDetails(user, config), redirect: '/app' });
  });

  // I tell the browser who is signed in right now. The pages call this when they load so they can show the
  // person's name and role, and they send them back to sign-in if the session has ended.
  router.get('/me', RequireSignedInApi, (req, res) => {
    // I also say whether there is a photo, so the avatar knows whether to ask for it.
    const hasPhoto = Boolean(profileService && profileService.HasPhoto(req.currentUser));
    res.json({ user: Object.assign(ToPublicUserDetails(req.currentUser, config), { hasPhoto }) });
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
    // Changing a password bumps the account's auth version, which signs out every other session. This session
    // is the one that just proved it knows the password, so I move it to the new version instead of ending it.
    const refreshed = accounts.FindActiveUser(req.currentUser.id);
    if (refreshed && req.session.user) req.session.user.authVersion = refreshed.authVersion || 0;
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
      const emailTaken = created.reason === 'email_taken';
      const message = emailTaken ? 'That email address is already linked to an account.' : 'Someone already has that username. Please pick another one.';
      return res.status(409).json({ error: message, fields: emailTaken ? { email: message } : { username: message } });
    }
    logger.LogInfo('New candidate account "' + result.values.username + '" from ' + req.ip);
    const token = accounts.CreateVerification(created.id);
    const verifyUrl = config.appOrigin + '/api/auth/verify-email?token=' + encodeURIComponent(token);
    let delivery = { sent: false };
    try {
      delivery = await mailer.Send(Object.assign({ to: result.values.email, redirectUsername: result.values.username, subject: 'Verify your ' + Brand.fullName + ' email' },
        BuildActionEmail({ heading: 'Verify your email', intro: 'Hello ' + result.values.displayName + ', press the button below to verify your email address and finish creating your account. The link expires in 1 hour.',
          buttonLabel: 'Verify email', url: verifyUrl, footnote: 'If you did not create this account, you can ignore this email.' })));
    } catch (error) {
      logger.LogError('Candidate verification email could not be sent: ' + error.message);
    }
    return res.status(201).json({ ok: true, emailSent: Boolean(delivery.sent), redirect: '/?registered=1' });
  });


  // I consume a verification link once and send the visitor back to sign-in with a simple result message.
  router.get('/verify-email', (req, res) => res.redirect('/?verified=' + (accounts.VerifyCandidateEmail(req.query.token) ? '1' : '0')));

  // I always return the same response for reset requests, whether or not the email belongs to an account.
  router.post('/forgot-password', CreateRateLimiter({ windowMs: 60 * 60 * 1000, limit: 5, message: 'Too many reset requests. Please try again later.' }), async (req, res) => {
    const reset = accounts.CreatePasswordReset((req.body || {}).email);
    if (reset) {
      const resetUrl = config.appOrigin + '/reset-password?token=' + encodeURIComponent(reset.token);
      try {
        await mailer.Send(Object.assign({ to: reset.email, redirectUsername: reset.username, subject: 'Reset your ' + Brand.fullName + ' password' },
          BuildActionEmail({ heading: 'Reset your password', intro: 'Press the button below to choose a new password. The link expires in 30 minutes.',
            buttonLabel: 'Reset password', url: resetUrl, footnote: 'If you did not ask for this, you can ignore this email. Your password has not changed.' })));
      } catch (error) {
        logger.LogError('Password reset email could not be sent: ' + error.message);
      }
    }
    return res.json({ ok: true, message: 'If an account matches that email, a reset link will be sent.' });
  });

  // I accept a new password only when the one-time reset token is valid and unused.
  router.post('/reset-password', CreateRateLimiter({ windowMs: 15 * 60 * 1000, limit: 10, message: 'Too many reset attempts. Please wait before trying again.' }), async (req, res) => {
    const body = req.body || {};
    const result = await accounts.ResetPassword(body.token, body.password);
    return result.ok ? res.json({ ok: true }) : res.status(400).json({ error: result.error });
  });

  // I send a fresh one-hour verification link only to the signed-in, unverified candidate.
  router.post('/resend-verification', RequireSignedInApi, CreateRateLimiter({ windowMs: 60 * 60 * 1000, limit: 3, message: 'Too many verification emails requested. Please wait before trying again.' }), async (req, res) => {
    const pending = accounts.ResendVerification(req.currentUser);
    if (pending) {
      const verifyUrl = config.appOrigin + '/api/auth/verify-email?token=' + encodeURIComponent(pending.token);
      try {
        const delivery = await mailer.Send(Object.assign({ to: pending.email, redirectUsername: req.currentUser.username, subject: 'Verify your ' + Brand.fullName + ' email' },
          BuildActionEmail({ heading: 'Verify your email', intro: 'Press the button below to verify your email address. The link expires in 1 hour.', buttonLabel: 'Verify email', url: verifyUrl })));
        return res.json({ ok: true, message: delivery.sent ? 'A new verification link has been sent.' : 'Email delivery is disabled. Please contact the administrator.' });
      } catch (error) {
        logger.LogError('Candidate verification email could not be resent: ' + error.message);
        return res.json({ ok: true, message: 'The email could not be sent just now. Please try again later.' });
      }
    }
    return res.json({ ok: true, message: 'Your email is already verified.' });
  });

  if (candidateAccountService) AddCandidateAccountRoutes(router, { candidateAccountService, loginLimiter });

  return router;
}

module.exports = { CreateAuthRouter, SessionCookieName };
