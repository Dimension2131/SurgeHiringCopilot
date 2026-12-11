'use strict';

const nodemailer = require('nodemailer');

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
            from: config.emailFrom || 'Surge Hiring Copilot <no-reply@surgehiring.example>' };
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
  async function Send({ to, redirectUsername, subject, text, html }) {
    if (config.emailMode === 'off') {
      logger.LogInfo('Email is disabled; message was not sent.');
      return { sent: false, reason: 'off' };
    }
    const setup = await GetTransport();
    const recipient = config.emailMode === 'gmail_redirect'
      ? config.gmailRedirectBase.replace('{username}', encodeURIComponent(redirectUsername || String(to).split('@')[0]))
      : to;
    const result = await setup.transport.sendMail({ from: setup.from, to: recipient, subject, text, html });
    const previewUrl = nodemailer.getTestMessageUrl(result);
    if (previewUrl) logger.LogInfo('Ethereal email preview: ' + previewUrl);
    return { sent: true, previewUrl: previewUrl || null };
  }

  return { Send };
}

module.exports = { CreateEmailService };
