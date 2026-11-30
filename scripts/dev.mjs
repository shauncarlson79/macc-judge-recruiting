// Local preview of the client pages with no Google services.
// Run `npm run dev`, then open http://localhost:8080
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const port = Number(process.env.PORT) || 8080;
const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const vars = { version: 'dev' };

createServer((req, res) => {
  if (req.url !== '/' && req.url !== '/index.html') {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
    return;
  }
  // Mimic Apps Script's escaped <?= name ?> scriptlets.
  const html = readFileSync('src/client/index.html', 'utf8')
    .replace(/<\?=\s*(\w+)\s*\?>/g, (_, name) => escape(vars[name] ?? ''));
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(html);
}).listen(port, () => {
  process.stdout.write(`Preview running at http://localhost:${port}\n`);
});
