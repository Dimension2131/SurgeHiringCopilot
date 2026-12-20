'use strict';


const DefaultBrand = Object.freeze({ name: 'Surge', product: 'Hiring Copilot', careers: 'Careers', color: '#c51f2b' });

function ReadBrandText(value, fallback, name, maxLength) {
  const text = String(value === undefined ? '' : value).trim().replace(/\s+/g, ' ');
  if (text === '') return fallback;
  if (text.length > maxLength || !/^[\p{L}\p{N} .&'-]+$/u.test(text)) {
    throw new Error(name + ' must be 1 to ' + maxLength + ' characters: letters, digits, spaces or . & \' - (for example Acme).');
  }
  return text;
}

function Slugify(text) {
  const slug = String(text).normalize('NFKD').replace(/[^\x00-\x7F]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return slug || 'app';
}

function ReadBrand(env) {
  const source = env || {};
  const name = ReadBrandText(source.BRAND_NAME, DefaultBrand.name, 'BRAND_NAME', 24);
  const product = ReadBrandText(source.BRAND_PRODUCT, DefaultBrand.product, 'BRAND_PRODUCT', 30);
  const careers = ReadBrandText(source.BRAND_CAREERS, DefaultBrand.careers, 'BRAND_CAREERS', 24);
  const slug = Slugify(name);
  const domain = String(source.BRAND_EMAIL_DOMAIN || '').trim().toLowerCase() || slug + 'hiring.example';
  if (!/^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(domain)) {
    throw new Error('BRAND_EMAIL_DOMAIN must be a domain name such as mail.acme.example.');
  }
  const color = String(source.BRAND_COLOR || '').trim() || DefaultBrand.color;
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw new Error('BRAND_COLOR must look like #c51f2b.');
  return Object.freeze({
    name,
    lowerName: name.toLowerCase(),
    product,
    careers,
    fullName: name + ' ' + product,
    careersName: name + ' ' + careers,
    teamName: 'The ' + name + ' Hiring team',
    slug,
    domain,
    color: color.toLowerCase(),
    sessionCookieName: slug + '.sid',
    requestMarker: name.replace(/[^A-Za-z0-9]/g, '') + 'App',
    calendarProductId: '-//' + name + ' ' + product + '//Interviews//EN',
  });
}

const Brand = ReadBrand(process.env);

module.exports = { Brand, ReadBrand, Slugify, DefaultBrand };
