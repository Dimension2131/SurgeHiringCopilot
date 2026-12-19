'use strict';

const { Brand } = require('../config/Brand');
const { BuildMessageEmail } = require('./EmailTemplates');

const nodemailer = require('nodemailer');
const { BuildCalendarFile } = require('./CalendarFile');
const { CalendarSettings } = require('../config/CalendarRules');

// I create one mail sender for the selected mode. Ethereal is a safe preview inbox; Gmail mode rewrites every
// destination before SMTP sees it; off mode deliberately sends nothing.
function CreateEmailService(config, logger) {
  let transportPromise;

  // I prepare the transport only when a message is actually needed, so EMAIL_MODE=off needs no credentials.
  async function GetTransport() {
    if (!transportPromise) {
      transportPromise = (async () => {
        if (config.emailMode === 'ethereal') {
          const account = await nodemailer.createTestAccount();
          return { transport: nodemailer.createTransport({ host: account.smtp.host, port: account.smtp.port,
            secure: account.smtp.secure, auth: { user: account.user, pass: account.pass } }),
            from: config.emailFrom || Brand.fullName + ' <no-reply@' + Brand.domain + '>' };
        }
        if (config.emailMode === 'gmail_redirect') {
          return { transport: nodemailer.createTransport({ service: 'gmail', auth: {
            user: config.gmailUser, pass: config.gmailAppPassword,
          } }), from: config.gmailUser };
        }
        return null;
      })();
    }
    return transportPromise;
  }

  // I send a message only after checking the configured mode and, for Gmail testing, rewriting its recipient.
  async function Send({ to, redirectUsername, subject, text, html, invite }) {
    if (config.emailMode === 'off') {
      logger.LogInfo('Email is disabled; message was not sent.');
      return { sent: false, reason: 'off' };
    }
    const setup = await GetTransport();
    const recipient = config.emailMode === 'gmail_redirect'
      ? config.gmailRedirectBase.replace('{username}', encodeURIComponent(redirectUsername || String(to).split('@')[0]))
      : to;
    const mail = { from: setup.from, to: recipient, subject, text, html: html || BuildMessageEmail({ subject, text }) };
    // The invite names the person's own address even when delivery is redirected, and the sender as organiser.
    if (invite) {
      const bracketed = /<([^>]+)>/.exec(setup.from);
      mail.icalEvent = { filename: CalendarSettings.FILE_NAME, method: invite.method,
        content: BuildCalendarFile({ invite, organizerEmail: bracketed ? bracketed[1] : setup.from, attendeeEmail: to }) };
    }
    const result = await setup.transport.sendMail(mail);
    const previewUrl = nodemailer.getTestMessageUrl(result);
    if (previewUrl) logger.LogInfo('Ethereal email preview: ' + previewUrl);
    return { sent: true, previewUrl: previewUrl || null };
  }

  return { Send };
}

module.exports = { CreateEmailService };
