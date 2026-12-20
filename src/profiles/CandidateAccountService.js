'use strict';

const { Brand } = require('../config/Brand');
const { BuildActionEmail } = require('../email/EmailTemplates');

const crypto = require('node:crypto');
const { Roles } = require('../config/Roles');
const { VerifyPassword } = require('../auth/PasswordHasher');
const { ReadDisplayName, ReadEmailAddress, DisplayNameMessage, EmailAddressMessage } = require('../util/InputValidation');

const InvalidLinkMessage = 'That link is invalid or has expired. Ask for the change again from your profile page.';

function Refuse(status, error, fields) {
  return { ok: false, status, error, fields };
}

function RefuseField(status, fieldName, message) {
  return Refuse(status, message, { [fieldName]: message });
}

function HashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function CreateCandidateAccountService({ database, emailService, config, logger, getCurrentTime = () => new Date() }) {
  const emailChanges = database.emailChanges;

  async function CheckCandidatePassword(user, currentPassword) {
    if (user.role !== Roles.CANDIDATE) return Refuse(403, 'Only candidate accounts can change these details.');
    const record = database.FindByUsername(user.username);
    const isCorrect = typeof currentPassword === 'string' && currentPassword.length <= 128 &&
      await VerifyPassword(currentPassword, record.passwordHash);
    return isCorrect ? { ok: true, record } : RefuseField(400, 'currentPassword', 'Your current password is not correct.');
  }

  async function TrySendEmail(message) {
    try {
      return Boolean((await emailService.Send(message)).sent);
    } catch (error) {
      logger.LogError('An account change email could not be sent: ' + error.message);
      return false;
    }
  }

  async function ChangeName(user, body) {
    const checked = await CheckCandidatePassword(user, body.currentPassword);
    if (!checked.ok) return checked;
    const displayName = ReadDisplayName(body.displayName);
    if (!displayName) return RefuseField(400, 'displayName', DisplayNameMessage);
    emailChanges.RenameCandidate(user.id, displayName);
    return { ok: true, status: 200, displayName };
  }

  async function RequestEmailChange(user, body) {
    const checked = await CheckCandidatePassword(user, body.currentPassword);
    if (!checked.ok) return checked;
    const newEmail = ReadEmailAddress(body.email);
    if (!newEmail) return RefuseField(400, 'email', EmailAddressMessage);
    if (newEmail === String(checked.record.email || '').toLowerCase()) return RefuseField(400, 'email', 'That is already your email address.');
    if (emailChanges.IsEmailUsedByAnother(newEmail, user.id)) return RefuseField(409, 'email', 'That email address cannot be used because it is already linked to an account.');

    const token = crypto.randomBytes(32).toString('base64url');
    const lifetimeMinutes = config.verificationTokenMinutes || 60;
    emailChanges.SavePendingChange({
      userId: user.id, newEmail, tokenHash: HashToken(token), authVersion: checked.record.authVersion || 0,
      expiresAt: new Date(getCurrentTime().getTime() + lifetimeMinutes * 60 * 1000).toISOString(),
    });
    const confirmUrl = config.appOrigin + '/confirm-email?token=' + encodeURIComponent(token);
    const isSent = await TrySendEmail(Object.assign({ to: newEmail, redirectUsername: user.username, subject: 'Confirm your new ' + Brand.fullName + ' email' },
      BuildActionEmail({ heading: 'Confirm your new email', intro: 'Press the button below to confirm this as the email address for your account. The link expires in 1 hour.',
        buttonLabel: 'Confirm email address', url: confirmUrl, footnote: 'If you did not ask for this, ignore this email.' })));
    if (!isSent) {
      emailChanges.DeletePendingChange(user.id);
      return Refuse(503, 'The confirmation email could not be sent, so nothing was changed. Please try again later.');
    }
    return { ok: true, status: 200, pendingEmail: newEmail };
  }

  function FindPendingEmail(user) {
    const change = emailChanges.FindPendingChangeForUser(user.id, getCurrentTime().toISOString());
    return change ? change.newEmail : '';
  }

  async function ConfirmEmailChange(token) {
    if (typeof token !== 'string' || token.length < 32 || token.length > 128) return Refuse(400, InvalidLinkMessage);
    const applied = emailChanges.ApplyPendingChange(HashToken(token), getCurrentTime().toISOString());
    if (!applied.ok) return Refuse(400, InvalidLinkMessage);
    const { change, authVersion } = applied;
    if (change.oldEmail && change.isOldEmailVerified) {
      await TrySendEmail({
        to: change.oldEmail, redirectUsername: change.username, subject: 'Your ' + Brand.fullName + ' email was changed',
        text: 'The email address on your ' + Brand.fullName + ' account has been changed. If you did not make this change, contact the administrator.',
      });
    }
    return { ok: true, status: 200, userId: change.userId, authVersion };
  }

  return { ChangeName, RequestEmailChange, FindPendingEmail, ConfirmEmailChange };
}

module.exports = { CreateCandidateAccountService };
