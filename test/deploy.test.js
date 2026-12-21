'use strict';
// Tests for scripts/deploy.mjs with a fake network. No real Google calls; all credentials are made up at runtime.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const load = () => import(path.join(__dirname, '..', 'scripts', 'deploy.mjs'));
const fake = (s) => s + 'x'.repeat(12); // built at runtime so secret scanners don't flag test values
const SCRIPT_ID = 'Script_' + 'a1B2'.repeat(10);
const DEPLOYMENT_ID = 'AKfy' + 'c3D4'.repeat(12);

function fakeFetch(responses) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    const r = responses[calls.length - 1] || { status: 500, body: {} };
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body };
  };
  return { impl, calls };
}

const creds = { clientId: fake('cid'), clientSecret: fake('csec'), refreshToken: fake('rt') };
const files = [{ name: 'appsscript', type: 'JSON', source: '{}' }];

test('readCredentials: clasp 3 and clasp 2 formats', async () => {
  const { readCredentials } = await load();
  const v3 = JSON.stringify({ tokens: { default: { client_id: 'a', client_secret: 'b', refresh_token: 'c', type: 'authorized_user' } } });
  assert.deepEqual(readCredentials(v3), { clientId: 'a', clientSecret: 'b', refreshToken: 'c' });
  const v2 = JSON.stringify({ token: { refresh_token: 'c' }, oauth2ClientSettings: { clientId: 'a', clientSecret: 'b' } });
  assert.deepEqual(readCredentials(v2), { clientId: 'a', clientSecret: 'b', refreshToken: 'c' });
});

test('readCredentials: rejects bad files without echoing them', async () => {
  const { readCredentials, DeployError } = await load();
  assert.throws(() => readCredentials('not json'), DeployError);
  assert.throws(() => readCredentials(JSON.stringify({ tokens: { default: { client_id: 'a' } } })), /Run clasp login again/);
});

test('collectFiles: maps src/ to Apps Script files', async () => {
  const { collectFiles } = await load();
  const out = collectFiles(path.join(__dirname, '..', 'src'));
  const byName = Object.fromEntries(out.map((f) => [f.name, f.type]));
  assert.equal(byName.appsscript, 'JSON');
  assert.equal(byName['server/main'], 'SERVER_JS');
  assert.equal(byName['shared/goals'], 'SERVER_JS');
  assert.equal(byName['client/index'], 'HTML');
});

test('deploy: token, upload, version, then update the same deployment', async () => {
  const { deploy } = await load();
  const { impl, calls } = fakeFetch([
    { status: 200, body: { access_token: fake('at') } },
    { status: 200, body: {} },
    { status: 200, body: { versionNumber: 7 } },
    { status: 200, body: {} },
  ]);
  const v = await deploy({ fetchImpl: impl, creds, scriptId: SCRIPT_ID, deploymentId: DEPLOYMENT_ID, files, description: 'abc123' });
  assert.equal(v, 7);
  assert.equal(calls.length, 4);
  assert.equal(calls[0].url, 'https://oauth2.googleapis.com/token');
  assert.match(calls[0].init.body, /grant_type=refresh_token/);
  assert.equal(calls[1].init.method, 'PUT');
  assert.ok(calls[1].url.endsWith(`/${SCRIPT_ID}/content`));
  assert.deepEqual(JSON.parse(calls[1].init.body), { files });
  assert.ok(calls[2].url.endsWith(`/${SCRIPT_ID}/versions`));
  assert.ok(calls[3].url.endsWith(`/${SCRIPT_ID}/deployments/${DEPLOYMENT_ID}`));
  assert.deepEqual(JSON.parse(calls[3].init.body).deploymentConfig,
    { scriptId: SCRIPT_ID, versionNumber: 7, manifestFileName: 'appsscript', description: 'abc123' });
  assert.match(calls[1].init.headers.authorization, /^Bearer /);
});

test('deploy: stops at the first failure and reports the step', async () => {
  const { deploy } = await load();
  const { impl, calls } = fakeFetch([
    { status: 200, body: { access_token: fake('at') } },
    { status: 403, body: { error: { message: 'User has not enabled the Apps Script API.' } } },
  ]);
  await assert.rejects(
    deploy({ fetchImpl: impl, creds, scriptId: SCRIPT_ID, deploymentId: DEPLOYMENT_ID, files }),
    /Uploading code failed \(HTTP 403\): User has not enabled the Apps Script API/,
  );
  assert.equal(calls.length, 2); // no version or deployment change after a failed upload
});

test('deploy: an expired login fails at the token step without leaking the token', async () => {
  const { deploy } = await load();
  const { impl } = fakeFetch([{ status: 400, body: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } }]);
  await assert.rejects(
    deploy({ fetchImpl: impl, creds, scriptId: SCRIPT_ID, deploymentId: DEPLOYMENT_ID, files }),
    (err) => /Getting an access token failed/.test(err.message) && !err.message.includes(creds.refreshToken),
  );
});

test('deploy: rejects missing or malformed IDs before any network call', async () => {
  const { deploy } = await load();
  const { impl, calls } = fakeFetch([]);
  await assert.rejects(deploy({ fetchImpl: impl, creds, scriptId: '', deploymentId: DEPLOYMENT_ID, files }), /SCRIPT_ID/);
  await assert.rejects(deploy({ fetchImpl: impl, creds, scriptId: SCRIPT_ID, deploymentId: '../x?y', files }), /DEPLOYMENT_ID/);
  assert.equal(calls.length, 0);
});

test('deploy: network errors name the step that failed', async () => {
  const { deploy, DeployError } = await load();
  const err = new TypeError('fetch failed');
  err.cause = { code: 'ECONNRESET' };
  await assert.rejects(
    deploy({ fetchImpl: async () => { throw err; }, creds, scriptId: SCRIPT_ID, deploymentId: DEPLOYMENT_ID, files }),
    (e) => e instanceof DeployError && e.message === 'Getting an access token failed: ECONNRESET',
  );
});

test('deploy: a stalled request times out with a clear message', async () => {
  const { deploy } = await load();
  // Like a real pending request, keep the process alive until the abort fires (AbortSignal.timeout's timer doesn't).
  const stall = (url, init) => new Promise((_, reject) => {
    const keepAlive = setInterval(() => {}, 1000);
    init.signal.addEventListener('abort', () => { clearInterval(keepAlive); reject(init.signal.reason); });
  });
  await assert.rejects(
    deploy({ fetchImpl: stall, creds, scriptId: SCRIPT_ID, deploymentId: DEPLOYMENT_ID, files, timeoutMs: 50 }),
    /Getting an access token failed: timed out after 0\.05 seconds/,
  );
});

test('deploy: creating a version may take longer than the other steps', async () => {
  const { deploy } = await load();
  const answers = [{ access_token: 'tok' }, {}, { versionNumber: 7 }, {}];
  let n = 0;
  // Every step answers at once except "Creating a version", which answers after 120 ms: past timeoutMs, within versionTimeoutMs.
  const slowVersion = (url, init) => new Promise((resolve, reject) => {
    const body = answers[n++];
    const ms = url.endsWith('/versions') ? 120 : 0;
    const t = setTimeout(() => resolve({ ok: true, status: 200, json: async () => body }), ms);
    init.signal.addEventListener('abort', () => { clearTimeout(t); reject(init.signal.reason); });
  });
  const version = await deploy({ fetchImpl: slowVersion, creds, scriptId: SCRIPT_ID, deploymentId: DEPLOYMENT_ID, files, timeoutMs: 50, versionTimeoutMs: 1000 });
  assert.equal(version, 7);
  n = 0;
  await assert.rejects(
    deploy({ fetchImpl: slowVersion, creds, scriptId: SCRIPT_ID, deploymentId: DEPLOYMENT_ID, files, timeoutMs: 50, versionTimeoutMs: 60 }),
    /Creating a version failed: timed out after 0\.06 seconds/,
  );
});

test('deploy: upload-only (the club template) uploads the code and stops, with no deployment ID needed', async () => {
  const { deploy, DeployError } = await load();
  const { impl, calls } = fakeFetch([{ status: 200, body: { access_token: fake('at') } }, { status: 200, body: {} }]);
  const v = await deploy({ fetchImpl: impl, creds, scriptId: SCRIPT_ID, deploymentId: undefined, files, description: 'template', uploadOnly: true });
  assert.equal(v, null);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].init.method, 'PUT');
  assert.ok(calls[1].url.endsWith(`/${SCRIPT_ID}/content`));
  // Without upload-only, a missing deployment ID still stops before any network call.
  const none = fakeFetch([]);
  await assert.rejects(deploy({ fetchImpl: none.impl, creds, scriptId: SCRIPT_ID, deploymentId: '', files }), DeployError);
  assert.equal(none.calls.length, 0);
});
