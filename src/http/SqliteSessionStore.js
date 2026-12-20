'use strict';

function CreateSqliteSessionStore(expressSession, storage, options) {
  const settings = Object.assign({ fallbackTtlMs: 30 * 60 * 1000, touchMarginMs: 60 * 1000, pruneEveryMs: 10 * 60 * 1000 }, options || {});

  function ExpiryOf(session) {
    const stamp = session && session.cookie && session.cookie.expires ? new Date(session.cookie.expires).getTime() : NaN;
    return Number.isFinite(stamp) ? stamp : Date.now() + settings.fallbackTtlMs;
  }

  class SqliteSessionStore extends expressSession.Store {
    get(sid, callback) {
      try {
        const text = storage.Get(sid, Date.now());
        callback(null, text === undefined ? null : JSON.parse(text));
      } catch (error) {
        callback(null, null);
      }
    }

    set(sid, session, callback) {
      try {
        storage.Save(sid, JSON.stringify(session), ExpiryOf(session));
        callback(null);
      } catch (error) {
        callback(error);
      }
    }

    touch(sid, session, callback) {
      try {
        storage.Touch(sid, ExpiryOf(session), settings.touchMarginMs);
        callback(null);
      } catch (error) {
        callback(error);
      }
    }

    destroy(sid, callback) {
      try {
        storage.Destroy(sid);
        callback(null);
      } catch (error) {
        callback(error);
      }
    }
  }

  const store = new SqliteSessionStore();
  const timer = setInterval(() => { try { storage.DeleteExpired(Date.now()); } catch (error) { /* next round will retry */ } }, settings.pruneEveryMs);
  timer.unref();
  try { storage.DeleteExpired(Date.now()); } catch (error) { /* the table is still usable */ }
  store.Close = () => clearInterval(timer);
  return store;
}

module.exports = { CreateSqliteSessionStore };
