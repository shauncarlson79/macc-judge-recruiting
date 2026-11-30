/**
 * The members' Guide (src/shared/content.js): scripts, email templates, prayer, social media policy, videos, and
 * resources. Signed-in members only; it reads only the ScriptLibrary and Resources tabs, never invite or roster data.
 *
 * Browser-callable: memberContent (pinned by test/schema.test.js).
 */
var ContentApi = (function () {
  'use strict';

  function memberContent(token) {
    if (!Auth.session(token)) return { ok: false, signedIn: false };
    return { ok: true, guide: Content.guide(Db.readTable('ScriptLibrary'), Db.readTable('Resources')) };
  }

  return { memberContent: memberContent };
})();

// Browser-callable entry point (google.script.run). Keep this list in sync with test/schema.test.js.
function memberContent(token) { return publicCall_(function () { return ContentApi.memberContent(token); }); }
