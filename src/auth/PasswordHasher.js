'use strict';

const crypto = require('crypto');
const { promisify } = require('util');

const scrypt = promisify(crypto.scrypt);

const Parameters = { N: 16384, r: 8, p: 1, keyLength: 64, maxmem: 64 * 1024 * 1024 };

async function HashPassword(plain) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(plain, salt, Parameters.keyLength, {
    N: Parameters.N, r: Parameters.r, p: Parameters.p, maxmem: Parameters.maxmem,
  });
  return ['scrypt', Parameters.N, Parameters.r, Parameters.p, salt.toString('base64'), key.toString('base64')].join('$');
}

async function VerifyPassword(plain, stored) {
  const parts = typeof stored === 'string' ? stored.split('$') : [];
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    return false;
  }
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = Buffer.from(parts[4], 'base64');
  const expected = Buffer.from(parts[5], 'base64');
  if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p) || expected.length === 0) {
    return false;
  }
  const actual = await scrypt(plain, salt, expected.length, { N: n, r, p, maxmem: Parameters.maxmem });
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

let dummyHash = null;
async function VerifyAgainstDummy(plain) {
  if (!dummyHash) {
    dummyHash = await HashPassword(crypto.randomBytes(16).toString('hex'));
  }
  await VerifyPassword(plain, dummyHash);
  return false;
}

module.exports = { HashPassword, VerifyPassword, VerifyAgainstDummy };
