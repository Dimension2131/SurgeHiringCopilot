'use strict';

const { Brand } = require('../config/Brand');

// I build the HTML for every email this app sends, so they all look like one product: the wordmark on top, a clear
// heading, a short line of text and one big button, then a plain link in case the button does not work. Email programs
// ignore style sheets, so every style is written on the element itself, and the button is a table cell with a link
// inside it, which is the one button shape that looks the same in Outlook, Gmail and phone mail apps.
const Ink = '#1f2328';
const Muted = '#5b6168';
const Page = '#f3f4f6';
const Font = "-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

function Escape(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// I only ever let http and https addresses become links.
function SafeUrl(url) {
  const text = String(url || '');
  return /^https?:\/\//i.test(text) ? Escape(text) : '#';
}

function Wordmark() {
  return '<div style="font-family:' + Font + ';font-size:30px;line-height:36px;font-weight:700;letter-spacing:-0.02em;color:' + Ink + ';">'
    + Escape(Brand.lowerName) + ' <span style="font-weight:400;color:' + Brand.color + ';">' + Escape(Brand.product.toLowerCase()) + '</span></div>';
}

// I wrap content in the shared page: grey backdrop, white card, wordmark, then a small footer.
function Frame({ preheader, inner, align }) {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<meta name="color-scheme" content="light only"><title>' + Escape(Brand.fullName) + '</title></head>'
    + '<body style="margin:0;padding:0;background:' + Page + ';">'
    + '<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:' + Page + ';">' + Escape(preheader || '') + '</div>'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:' + Page + ';"><tr><td align="center" style="padding:32px 16px;">'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#ffffff;border-radius:16px;">'
    + '<tr><td align="' + (align || 'center') + '" style="padding:40px 40px 8px 40px;">' + Wordmark() + '</td></tr>'
    + '<tr><td align="' + (align || 'center') + '" style="padding:8px 40px 40px 40px;font-family:' + Font + ';color:' + Ink + ';">' + inner + '</td></tr>'
    + '</table>'
    + '<div style="max-width:560px;padding:20px 16px 0 16px;font-family:' + Font + ';font-size:12px;line-height:18px;color:' + Muted + ';text-align:center;">'
    + 'Sent by ' + Escape(Brand.fullName) + '. This is an automated message, so please do not reply to it.</div>'
    + '</td></tr></table></body></html>';
}

function Button(label, url) {
  return '<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto;"><tr>'
    + '<td align="center" bgcolor="' + Brand.color + '" style="border-radius:10px;background:' + Brand.color + ';">'
    + '<a href="' + SafeUrl(url) + '" target="_blank" style="display:inline-block;padding:16px 44px;font-family:' + Font + ';font-size:18px;line-height:24px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px;">'
    + Escape(label) + '</a></td></tr></table>';
}

// A message with one button: sign-up checks, password resets and email changes.
function BuildActionEmail({ heading, intro, buttonLabel, url, footnote, preheader }) {
  const inner = '<h1 style="margin:16px 0 20px 0;font-size:28px;line-height:36px;font-weight:700;color:' + Ink + ';">' + Escape(heading) + '</h1>'
    + '<p style="margin:0 0 28px 0;font-size:17px;line-height:26px;color:' + Ink + ';">' + Escape(intro) + '</p>'
    + Button(buttonLabel, url)
    + '<p style="margin:28px 0 0 0;font-size:14px;line-height:22px;color:' + Ink + ';">If you are having trouble with the button above, '
    + '<a href="' + SafeUrl(url) + '" target="_blank" style="color:#0b57d0;font-weight:700;">click here</a>.</p>'
    + (footnote ? '<p style="margin:20px 0 0 0;font-size:13px;line-height:20px;color:' + Muted + ';">' + Escape(footnote) + '</p>' : '');
  const text = heading + '\n\n' + intro + '\n\n' + buttonLabel + ': ' + url + (footnote ? '\n\n' + footnote : '');
  return { text, html: Frame({ preheader: preheader || intro, inner }) };
}

// I turn a plain-text message (an outcome, an interview invitation) into the same look: paragraphs stay paragraphs, and
// web addresses become links. Nothing in the text is ever treated as markup.
function BuildMessageEmail({ subject, text }) {
  const paragraphs = String(text || '').trim().split(/\n{2,}/).map((block) => {
    const lines = block.split('\n').map((line) => Escape(line).replace(/(https?:\/\/[^\s<]+)/g, (match) => '<a href="' + match + '" target="_blank" style="color:#0b57d0;">' + match + '</a>'));
    return '<p style="margin:0 0 16px 0;font-size:16px;line-height:25px;color:' + Ink + ';">' + lines.join('<br>') + '</p>';
  });
  const inner = (subject ? '<h1 style="margin:16px 0 20px 0;font-size:24px;line-height:32px;font-weight:700;color:' + Ink + ';">' + Escape(subject) + '</h1>' : '') + paragraphs.join('');
  return Frame({ preheader: String(text || '').slice(0, 110), inner, align: 'left' });
}

module.exports = { BuildActionEmail, BuildMessageEmail, Escape };
