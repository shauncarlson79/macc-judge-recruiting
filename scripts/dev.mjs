// Local preview of the client pages with no Google services.
// Run `npm run dev`, then open http://localhost:8080
//
// The preview adds a fake google.script.run with made-up people so the sign-in screens can be tried:
// any email works, the code is always 123456, and student@example.com has only one person to act for.
// This fake exists only in the preview; it is never part of the Apps Script project.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const port = Number(process.env.PORT) || 8080;
const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const vars = { version: 'dev' };

const FAKE_SERVER = `
<script>
(function () {
  var TOKEN = 'a'.repeat(64);
  var family = [
    { id: 'p1', first_name: 'Pat', last_initial: 'E', role: 'parent' },
    { id: 's1', first_name: 'Sam', last_initial: 'E', role: 'student' },
    { id: 's2', first_name: 'Sky', last_initial: 'E', role: 'student' }
  ];
  var solo = [{ id: 's9', first_name: 'Robin', last_initial: 'S', role: 'student' }];
  var signedInAs = null;
  var handlers = {
    requestCode: function () { return { ok: true, message: 'If that email is on the club roster, a sign-in code is on its way.' }; },
    verifyCode: function (email, code) {
      if (code !== '123456') return { ok: false, message: 'That code is wrong or has expired. Check your newest email, or ask for a new code.' };
      signedInAs = /^student@/i.test(email) ? solo : family;
      return { ok: true, token: TOKEN, me: signedInAs[0], actors: signedInAs };
    },
    whoAmI: function (token) {
      if (token !== TOKEN) return { ok: false, signedIn: false };
      var people = signedInAs || family;
      return { ok: true, me: people[0], actors: people };
    },
    signOut: function () { signedInAs = null; return { ok: true }; }
  };
  function runner(success, failure) {
    var r = {
      withSuccessHandler: function (f) { return runner(f, failure); },
      withFailureHandler: function (f) { return runner(success, f); }
    };
    Object.keys(handlers).forEach(function (name) {
      r[name] = function () {
        var args = arguments;
        setTimeout(function () { if (success) success(handlers[name].apply(null, args)); }, 250);
      };
    });
    return r;
  }
  window.google = { script: { run: runner(null, null) } };
  document.addEventListener('DOMContentLoaded', function () {
    var b = document.createElement('div');
    b.textContent = 'Preview only: any email works; the code is 123456.';
    b.setAttribute('style', 'background:#222;color:#fff;font:600 13px system-ui;padding:6px 12px;text-align:center');
    document.body.insertBefore(b, document.body.firstChild);
  });
})();
</script>`;

createServer((req, res) => {
  const url = req.url.split('#')[0];
  if (url !== '/' && url !== '/index.html') {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
    return;
  }
  // Mimic Apps Script: escaped <?= name ?> scriptlets, and the viewport tag main.js adds with addMetaTag.
  const html = readFileSync('src/client/index.html', 'utf8')
    .replace(/<\?=\s*(\w+)\s*\?>/g, (_, name) => escape(vars[name] ?? ''))
    .replace('<head>', '<head>\n  <meta name="viewport" content="width=device-width, initial-scale=1">')
    .replace('</head>', FAKE_SERVER + '\n</head>');
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(html);
}).listen(port, '127.0.0.1', () => {
  process.stdout.write(`Preview running at http://localhost:${port}\n`);
});
