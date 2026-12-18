/**
 * Sign-in: emailed 6-digit codes and 30-day sessions.
 *
 * - Codes and session tokens come from Utilities.getUuid() (Java's SecureRandom); only their SHA-256 hashes are kept.
 * - requestCode always gives the same answer, so nobody can learn who is on the roster.
 * - Limits: 3 codes per email per 15 minutes, 100 emails sent per hour for the whole app, 5 wrong tries per code.
 *   Unknown emails never count toward the hourly limit, so they can't be used to lock others out.
 * - Nothing here logs. Browser-callable functions return { ok, ... } and never expose internal errors.
 *
 * Browser-callable: requestCode, verifyCode, whoAmI, signOut (pinned by test/schema.test.js).
 */
var Auth = (function () {
  'use strict';

  var CODE_TTL_MS = 10 * 60 * 1000;
  var CODE_TRIES = 5;
  var PER_EMAIL = { limit: 3, windowMs: 15 * 60 * 1000 };
  var GLOBAL = { limit: 100, windowMs: 60 * 60 * 1000 };
  var SESSION_CACHE_SECONDS = 1800; // ended sign-ins clear their entry (signOut, revokeSessions); the roster is still read every call
  var SENT = 'If that email is on the club roster, a sign-in code is on its way. It expires in 10 minutes.';
  var BAD_CODE = 'That code is wrong or has expired. Check your newest email, or ask for a new code.';

  function cache() { return CacheService.getScriptCache(); }

  function sha256Hex(text) {
    var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
    return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
  }

  /** Random hex from UUIDs, skipping the fixed version and variant characters. */
  function randomHex(length) {
    var out = '';
    while (out.length < length) {
      var hex = Utilities.getUuid().replace(/-/g, '');
      out += hex.slice(0, 12) + hex.slice(13, 16) + hex.slice(17);
    }
    return out.slice(0, length);
  }

  /** Uniform random digits by rejection sampling of hex characters. */
  function randomDigits(n) {
    var out = '';
    while (out.length < n) {
      var hex = randomHex(32);
      for (var i = 0; i < hex.length && out.length < n; i++) {
        var v = parseInt(hex.charAt(i), 16);
        if (v < 10) out += String(v);
      }
    }
    return out;
  }

  function readJson(key) {
    var raw = cache().get(key);
    if (!raw) return null;
    try { return JSON.parse(raw); } catch (e) { return null; }
  }

  /** Counts an event in a fixed window. Returns true while the count stays within the limit. */
  function allow(key, rule, now) {
    var rec = readJson(key);
    if (!rec || rec.resetAt <= now) rec = { count: 0, resetAt: now + rule.windowMs };
    rec.count++;
    cache().put(key, JSON.stringify(rec), Math.ceil((rec.resetAt - now) / 1000));
    return rec.count <= rule.limit;
  }

  function findActiveByEmail(email, roster) {
    var rows = roster || Db.readTable('Roster');
    for (var i = 0; i < rows.length; i++) {
      if (Access.isValidMember(rows[i]) && Access.normalizeEmail(rows[i].email) === email) return rows[i];
    }
    return null;
  }

  function requestCode(email) {
    var e = Access.normalizeEmail(email);
    if (!e) return { ok: true, message: SENT };
    var emailKey = sha256Hex(e);
    var codeKey = 'code:' + emailKey;
    // Under the lock: limits and the new code. The email itself is sent after the lock is released.
    var pending = Db.withLock(function () {
      var now = authNow_();
      if (!allow('rl:email:' + emailKey, PER_EMAIL, now)) return null;
      if (!findActiveByEmail(e)) return null;
      if (!allow('rl:global', GLOBAL, now)) return null; // counts only real members about to be emailed
      var code = randomDigits(6);
      var previous = cache().get(codeKey);
      cache().put(codeKey, JSON.stringify({ hash: sha256Hex(code + ':' + e), tries: 0, expiresAt: now + CODE_TTL_MS }),
        Math.ceil(CODE_TTL_MS / 1000));
      return { code: code, previous: previous };
    });
    if (pending) {
      try {
        var cfg = Db.config().values; // the club's names and contact email come from Settings
        Email.sendCode(e, pending.code, cfg.contact_email, { shortName: cfg.club_short_name, fullName: cfg.club_full_name });
      } catch (err) {
        // Keep the earlier code usable and give the same answer as for any other email.
        if (pending.previous) cache().put(codeKey, pending.previous, Math.ceil(CODE_TTL_MS / 1000));
        else cache().remove(codeKey);
      }
    }
    return { ok: true, message: SENT };
  }

  function verifyCode(email, code) {
    var e = Access.normalizeEmail(email);
    var c = String(code == null ? '' : code).replace(/\s+/g, '');
    if (!e || !/^\d{6}$/.test(c)) return { ok: false, message: BAD_CODE };
    // The lock hands back the answer and, apart from it, who signed in and the roster, so roster rows are never on
    // the answer itself (PR #81 review).
    var done = Db.withLock(function () {
      var now = authNow_();
      var key = 'code:' + sha256Hex(e);
      var rec = readJson(key);
      if (!rec || rec.expiresAt <= now) { cache().remove(key); return { out: { ok: false, message: BAD_CODE } }; }
      if (!Access.safeEqual(rec.hash, sha256Hex(c + ':' + e))) {
        rec.tries++;
        if (rec.tries >= CODE_TRIES) cache().remove(key);
        else cache().put(key, JSON.stringify(rec), Math.max(1, Math.ceil((rec.expiresAt - now) / 1000)));
        return { out: { ok: false, message: BAD_CODE } };
      }
      cache().remove(key);
      var roster = Db.readTable('Roster'); // read once, before the writes below make Db forget it
      var person = findActiveByEmail(e, roster);
      if (!person) return { out: { ok: false, message: BAD_CODE } };
      var token = randomHex(64);
      var days = Db.config().values.session_days;
      Db.append('Sessions', {
        token_hash: sha256Hex(token),
        roster_id: person.id,
        created_at: new Date(now).toISOString(),
        expires_at: new Date(now + days * 86400000).toISOString(),
        last_seen_at: new Date(now).toISOString()
      });
      Db.append('AuditLog', {
        at: new Date(now).toISOString(), actor_id: person.id, action: 'sign_in', table: 'Sessions', row_id: '', summary: 'Signed in'
      });
      var info = describe(person, roster);
      info.token = token;
      return { out: info, s: { me: person, roster: roster } };
    });
    var out = done.out;
    if (!out.ok) return out;
    // Someone who recruits only as one person goes straight to their hub, so it comes back with the sign-in
    // (speed audit Q1). Anyone with a choice picks first, and their hub loads after.
    var only = out.actors.length === 1 ? out.actors[0] : null;
    if (only && isRecruitAs(done.s.me, only)) withHub(out, done.s, only.id);
    return out;
  }

  /** An admin's own row lands on the Admin home, not a hub; everyone else recruits as the actor. */
  function isRecruitAs(me, actor) { return !!actor && me.role !== 'admin'; }

  /**
   * Adds the hub for actorId to a sign-in answer, when the person may act for them (InvitesApi.hubFor checks again).
   * A hub that fails to build is simply left out: the browser asks for it the usual way.
   */
  function withHub(out, s, actorId) {
    try {
      var hub = InvitesApi.hubFor(s, actorId);
      if (hub && hub.ok) out.hub = hub;
    } catch (e) { /* the browser loads the hub on its own */ }
    return out;
  }

  /** The signed-in roster row for a token, or null. Expired, unknown, or removed people get null. */
  function session(token) {
    if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) return null;
    var hash = sha256Hex(token);
    var now = authNow_();
    var hit = readJson('sess:' + hash);
    var rosterId = null;
    if (hit && hit.expiresAt > now) {
      rosterId = hit.rosterId;
    } else {
      var rows = Db.readTable('Sessions');
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].token_hash === hash) {
          var expires = Date.parse(rows[i].expires_at);
          if (!(expires > now)) return null;
          rosterId = rows[i].roster_id;
          cache().put('sess:' + hash, JSON.stringify({ rosterId: rosterId, expiresAt: Math.min(expires, now + SESSION_CACHE_SECONDS * 1000) }),
            SESSION_CACHE_SECONDS);
          break;
        }
      }
    }
    if (!rosterId) return null;
    var roster = Db.readTable('Roster');
    for (var j = 0; j < roster.length; j++) {
      if (roster[j].id === rosterId) return Access.isValidMember(roster[j]) ? { me: roster[j], roster: roster } : null;
    }
    return null;
  }

  function describe(me, roster) {
    var all = roster || Db.readTable('Roster');
    return {
      ok: true,
      me: { id: me.id, first_name: me.first_name, last_initial: me.last_initial, role: me.role },
      actors: Access.actorsFor(me, all)
    };
  }

  /**
   * The signed-in person and who they may recruit as. With hubActorId (the person this device last recruited as), the
   * hub for them comes back too, saving the browser a second call on every app open (speed audit Q1). viewingAs: an
   * admin's device was seeing the app as that person.
   */
  function whoAmI(token, hubActorId, viewingAs) {
    var s = session(token);
    if (!s) return { ok: false, signedIn: false };
    var out = describe(s.me, s.roster);
    // An admin lands on the Admin home (no hub) unless the device was seeing the app as someone.
    var wantsHub = typeof hubActorId === 'string' && hubActorId && (s.me.role !== 'admin' || viewingAs === true);
    if (wantsHub) withHub(out, s, hubActorId);
    return out;
  }

  function signOut(token) {
    if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) return { ok: true };
    var hash = sha256Hex(token);
    // Expire the row first, then drop the cached copy, so a request in between can't re-cache a live session.
    Db.update('Sessions', 'token_hash', hash, { expires_at: new Date(authNow_()).toISOString() });
    cache().remove('sess:' + hash);
    return { ok: true };
  }

  /**
   * Ends every live session of one roster member, for when an admin changes their email or makes them inactive
   * (src/server/admin.js). keepToken's session stays, so an admin editing their own row isn't signed out. Like
   * signOut, rows are expired first and cached copies dropped after. Returns how many sessions were ended.
   */
  function revokeSessions(rosterId, keepToken) {
    var id = String(rosterId == null ? '' : rosterId).trim();
    if (!id) return 0;
    var keep = typeof keepToken === 'string' && /^[0-9a-f]{64}$/.test(keepToken) ? sha256Hex(keepToken) : '';
    return Db.withLock(function () {
      var now = authNow_();
      var hashes = Db.readTable('Sessions').filter(function (r) {
        return String(r.roster_id).trim() === id && r.token_hash && r.token_hash !== keep && Date.parse(r.expires_at) > now;
      }).map(function (r) { return String(r.token_hash); });
      var stamp = new Date(now).toISOString();
      hashes.forEach(function (h) { Db.update('Sessions', 'token_hash', h, { expires_at: stamp }); });
      // Save the expired rows now (a caller's outer lock would only save them later), so a request that misses the
      // cache can't read the old rows and cache the session again.
      if (hashes.length) SpreadsheetApp.flush();
      hashes.forEach(function (h) { cache().remove('sess:' + h); });
      return hashes.length;
    });
  }

  return {
    requestCode: requestCode,
    verifyCode: verifyCode,
    session: session,
    whoAmI: whoAmI,
    signOut: signOut,
    revokeSessions: revokeSessions,
    sha256Hex: sha256Hex,
    randomDigits: randomDigits,
    randomHex: randomHex,
    MESSAGES: { SENT: SENT, BAD_CODE: BAD_CODE }
  };
})();

/** Current time in ms. A separate function so tests can control the clock. */
function authNow_() {
  return Date.now();
}

/** Runs a browser-callable handler; unexpected errors become a plain message with no internal detail. */
function publicCall_(fn) {
  try {
    return fn();
  } catch (e) {
    return { ok: false, message: 'Something went wrong. Please try again in a minute.' };
  }
}

// Browser-callable entry points (google.script.run). Keep this list in sync with test/schema.test.js.
function requestCode(email) { return publicCall_(function () { return Auth.requestCode(email); }); }
function verifyCode(email, code) { return publicCall_(function () { return Auth.verifyCode(email, code); }); }
function whoAmI(token, hubActorId, viewingAs) { return publicCall_(function () { return Auth.whoAmI(token, hubActorId, viewingAs); }); }
function signOut(token) { return publicCall_(function () { return Auth.signOut(token); }); }
