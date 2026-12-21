// Deploys src/ to an Apps Script project and points an existing web-app deployment at the new version,
// so the web app URL never changes. No dependencies: uses Node's built-in fetch and the Apps Script API.
//
// Usage (CI runs this; see docs/deploy.md):
//   CLASPRC_PATH=/path/to/.clasprc.json SCRIPT_ID=... DEPLOYMENT_ID=... node scripts/deploy.mjs --description "abc123"
//   SCRIPT_ID=... node scripts/deploy.mjs --upload-only   (the club template sheet: new copies take the uploaded code,
//                                                          so it needs no version and no web-app deployment)
//
// The credential file comes from a one-time `clasp login` in Google Cloud Shell. This script never prints tokens.
import { readFileSync, readdirSync, statSync, realpathSync } from 'node:fs';
import { join, relative, extname, sep } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://script.googleapis.com/v1/projects';
const ID_RE = /^[A-Za-z0-9_-]{10,120}$/;
const DEFAULT_TIMEOUT_MS = 30000;
// Saving a version of a large project can take Google over a minute, most often on a new project's first deploys.
const VERSION_TIMEOUT_MS = 120000;

export class DeployError extends Error {}

/** Reads OAuth client and refresh token from a clasp credential file (clasp 3 or clasp 2 format). */
export function readCredentials(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new DeployError('Credential file is not valid JSON.');
  }
  const t = data?.tokens?.default; // clasp 3
  if (t && t.client_id && t.client_secret && t.refresh_token) {
    return { clientId: t.client_id, clientSecret: t.client_secret, refreshToken: t.refresh_token };
  }
  const c = data?.oauth2ClientSettings; // clasp 2
  if (c && c.clientId && c.clientSecret && data?.token?.refresh_token) {
    return { clientId: c.clientId, clientSecret: c.clientSecret, refreshToken: data.token.refresh_token };
  }
  throw new DeployError('Credential file has no client ID, client secret, and refresh token. Run clasp login again.');
}

/** Builds the Apps Script file list from src/: .js and .gs as server code, .html as HTML, appsscript.json as the manifest. */
export function collectFiles(srcDir) {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) { walk(p); continue; }
      const rel = relative(srcDir, p).split(sep).join('/');
      const ext = extname(rel);
      const base = rel.slice(0, -ext.length);
      const source = readFileSync(p, 'utf8');
      if (rel === 'appsscript.json') files.push({ name: 'appsscript', type: 'JSON', source });
      else if (ext === '.js' || ext === '.gs') files.push({ name: base, type: 'SERVER_JS', source });
      else if (ext === '.html') files.push({ name: base, type: 'HTML', source });
    }
  };
  walk(srcDir);
  if (!files.some((f) => f.type === 'JSON')) throw new DeployError('src/appsscript.json is missing.');
  return files;
}

async function call(fetchImpl, url, init, step, timeoutMs) {
  let res;
  try {
    res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    // Name the step so the log shows how far the deploy got. Never include request details (they hold tokens).
    const why = err?.name === 'TimeoutError' ? `timed out after ${timeoutMs / 1000} seconds` : (err?.cause?.code || 'network error');
    throw new DeployError(`${step} failed: ${why}`);
  }
  let body = {};
  try { body = await res.json(); } catch { /* empty or non-JSON body */ }
  if (!res.ok) {
    const detail = body?.error?.message || body?.error_description || body?.error || `HTTP ${res.status}`;
    throw new DeployError(`${step} failed (HTTP ${res.status}): ${typeof detail === 'string' ? detail : 'see Google response'}`);
  }
  return body;
}

/** Runs the three Apps Script API steps. Returns the new version number (null with uploadOnly: the upload step only). */
export async function deploy({ fetchImpl = fetch, creds, scriptId, deploymentId, files, description, timeoutMs = DEFAULT_TIMEOUT_MS,
  versionTimeoutMs = VERSION_TIMEOUT_MS, uploadOnly = false }) {
  if (!ID_RE.test(scriptId || '')) throw new DeployError('SCRIPT_ID is missing or not a valid ID.');
  if (!uploadOnly && !ID_RE.test(deploymentId || '')) throw new DeployError('DEPLOYMENT_ID is missing or not a valid ID.');
  const desc = String(description || 'deploy').slice(0, 100);

  const token = await call(fetchImpl, TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: creds.refreshToken,
      grant_type: 'refresh_token',
    }).toString(),
  }, 'Getting an access token', timeoutMs);
  if (!token.access_token) throw new DeployError('Getting an access token failed: no token returned.');
  const headers = { authorization: `Bearer ${token.access_token}`, 'content-type': 'application/json' };

  await call(fetchImpl, `${API}/${scriptId}/content`, {
    method: 'PUT', headers, body: JSON.stringify({ files }),
  }, 'Uploading code', timeoutMs);
  if (uploadOnly) return null;

  const version = await call(fetchImpl, `${API}/${scriptId}/versions`, {
    method: 'POST', headers, body: JSON.stringify({ description: desc }),
  }, 'Creating a version', Math.max(timeoutMs, versionTimeoutMs));
  if (!Number.isInteger(version.versionNumber)) throw new DeployError('Creating a version failed: no version number returned.');

  await call(fetchImpl, `${API}/${scriptId}/deployments/${deploymentId}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      deploymentConfig: { scriptId, versionNumber: version.versionNumber, manifestFileName: 'appsscript', description: desc },
    }),
  }, 'Updating the deployment', timeoutMs);

  return version.versionNumber;
}

async function main() {
  const args = process.argv.slice(2);
  const i = args.indexOf('--description');
  const description = i >= 0 ? args[i + 1] : 'manual deploy';
  const uploadOnly = args.includes('--upload-only');
  const credPath = process.env.CLASPRC_PATH || join(homedir(), '.clasprc.json');
  let text;
  try {
    text = readFileSync(credPath, 'utf8');
  } catch {
    throw new DeployError(`No credential file at ${credPath}. See docs/deploy.md.`);
  }
  const version = await deploy({
    creds: readCredentials(text),
    scriptId: process.env.SCRIPT_ID,
    deploymentId: process.env.DEPLOYMENT_ID,
    files: collectFiles(fileURLToPath(new URL('../src', import.meta.url))),
    description,
    uploadOnly,
  });
  process.stdout.write(uploadOnly ? 'Uploaded the code (no version or deployment).\n' : `Deployed version ${version}.\n`);
}

const invokedPath = process.argv[1] ? pathToFileURL(realpathSync(process.argv[1])).href : '';
if (import.meta.url === invokedPath) {
  main().catch((err) => {
    process.stderr.write(`Deploy failed: ${err instanceof DeployError ? err.message : 'unexpected error'}\n`);
    process.exit(1);
  });
}
