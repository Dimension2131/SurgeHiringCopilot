'use strict';

const crypto = require('crypto');
const { promisify } = require('util');

const scrypt = promisify(crypto.scrypt);

// These are the settings for scrypt, the hashing method I use. It is built into Node, so there is nothing
// extra to install, and it is deliberately slow and memory-hungry, which makes mass password guessing
// expensive.
const Parameters = { N: 16384, r: 8, p: 1, keyLength: 64, maxmem: 64 * 1024 * 1024 };

// I turn a password into a hash that is safe to store. I add a fresh random "salt" each time, so two
// people with the same password get different hashes. The result looks like scrypt$N$r$p$salt$hash (salt
// and hash are base64, so they never contain a "$"). I need this because the database must never hold a
// real password, only something that cannot be reversed.
async function HashPassword(plain) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(plain, salt, Parameters.keyLength, {
    N: Parameters.N, r: Parameters.r, p: Parameters.p, maxmem: Parameters.maxmem,
  });
  return ['scrypt', Parameters.N, Parameters.r, Parameters.p, salt.toString('base64'), key.toString('base64')].join('$');
}

// I check a typed password against a stored hash. I re-hash the typed password with the same salt and
// settings and compare the two. The comparison uses timingSafeEqual so the time it takes does not leak how
// many characters matched. Anything that does not look like one of my hashes simply returns false.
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

// When someone types a username that does not exist, I still do the same slow hashing work against a
// made-up hash. That way "no such user" takes as long as "wrong password", so response times cannot be
// used to find out which usernames exist. The fake hash is created once and then reused.
let dummyHash = null;
async function VerifyAgainstDummy(plain) {
  if (!dummyHash) {
    dummyHash = await HashPassword(crypto.randomBytes(16).toString('hex'));
  }
  await VerifyPassword(plain, dummyHash);
  return false;
}

module.exports = { HashPassword, VerifyPassword, VerifyAgainstDummy };
