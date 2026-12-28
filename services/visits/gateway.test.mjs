import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { createGateway } from './gateway.mjs';

const same = { 'sec-fetch-site': 'same-origin', origin: 'https://visits.lan', authorization: 'Bearer null' };
const secret = 'private-server-token-';

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

function request(base, path, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(`${base}${path}`, { method, headers: { ...(body ? { 'content-length': Buffer.byteLength(body) } : {}), ...headers } }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

async function fixture(t) {
  const state = { logins: 0, requests: [], expired: false, heartbeat: 200, loginStatus: 200, force401: false };
  const upstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    state.requests.push({ url: req.url, headers: req.headers, bytes: body.length });
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-headers', '*');
    res.setHeader('access-control-allow-credentials', 'true');
    res.setHeader('access-control-allow-private-network', 'true');
    res.setHeader('x-frame-options', 'SAMEORIGIN');
    res.setHeader('content-security-policy', "default-src 'self'; script-src 'self' 'unsafe-eval'; connect-src 'self' https:; frame-src 'self' http: https:; frame-ancestors 'none'");
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/auth/login') {
      state.logins++;
      assert.deepEqual(JSON.parse(body), { username: 'viewer', password: 'test-only-password' });
      res.writeHead(state.loginStatus);
      return res.end(JSON.stringify({ token: secret + state.logins }));
    }
    if (req.url === '/api/heartbeat') { res.writeHead(state.heartbeat); return res.end('{}'); }
    if (req.url === '/api/auth/sso') return res.end(JSON.stringify({ token: 'sso-secret' }));
    if (req.url === '/api/large') {
      const block = Buffer.alloc(64 * 1024, 'x');
      for (let i = 0; i < 160; i++) {
        if (!res.write(block)) await once(res, 'drain');
      }
      return res.end();
    }
    const authorized = req.headers.authorization === `Bearer ${secret}${state.expired ? 2 : state.logins}`;
    if (state.force401 || !authorized) { res.writeHead(401); return res.end('{"error":"unauthorized"}'); }
    return res.end(JSON.stringify({ id: 'user', bytes: body.length }));
  });
  const upstreamUrl = await listen(upstream);
  const logs = [];
  const gateway = createGateway({ UPSTREAM: upstreamUrl, UMAMI_USER: 'viewer', UMAMI_PASSWORD: 'test-only-password' }, line => logs.push(line));
  const base = await listen(gateway);
  t.after(async () => {
    gateway.closeAllConnections();
    upstream.closeAllConnections();
    await Promise.all([new Promise(resolve => gateway.close(resolve)), new Promise(resolve => upstream.close(resolve))]);
    assert.ok(!JSON.stringify(logs).includes(secret));
    assert.ok(!JSON.stringify(logs).includes('test-only-password'));
  });
  return { base, upstream, state, logs };
}

test('signs only same-origin API requests and strips inbound credentials and CORS', async t => {
  const { base, state, logs } = await fixture(t);
  for (const headers of [same, { 'sec-fetch-site': 'same-origin' }]) {
    const result = await request(base, '/api/data', { headers });
    assert.equal(result.status, 200);
    assert.ok(!result.body.includes(secret));
    assert.equal(state.requests.at(-1).headers.authorization, `Bearer ${secret}1`);
  }
  for (const headers of [
    { 'sec-fetch-site': 'cross-site', origin: 'https://foreign.example', authorization: 'Bearer supplied', cookie: 'session=old' },
    { ...same, origin: 'https://foreign.example' },
    { ...same, 'sec-fetch-site': 'same-site' },
    { authorization: 'Bearer supplied' },
  ]) {
    const result = await request(base, '/api/data', { headers });
    assert.equal(result.status, 401);
    assert.equal(state.requests.at(-1).headers.authorization, undefined);
    assert.equal(state.requests.at(-1).headers.cookie, undefined);
    assert.ok(!Object.keys(result.headers).some(name => name.startsWith('access-control-')));
    assert.equal(result.headers['cache-control'], 'no-store');
    assert.match(result.headers.vary, /Sec-Fetch-Site/);
    assert.match(result.headers.vary, /Origin/);
  }
  assert.equal(state.logins, 1);
  assert.deepEqual(logs, []);
});

test('rejects cross-site state changes before contacting Umami', async t => {
  const { base, state } = await fixture(t);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
    const result = await request(base, '/api/data', { method, headers: { 'sec-fetch-site': 'cross-site' }, body: 'no' });
    assert.equal(result.status, 403);
    assert.equal(result.headers['access-control-allow-origin'], undefined);
  }
  assert.equal(state.requests.length, 0);
});

test('preserves CSP rules while allowing portfolio embedding and replay assets', async t => {
  const { base } = await fixture(t);
  const { headers } = await request(base, '/api/data', { headers: same });
  const csp = headers['content-security-policy'];
  for (const directive of [
    "default-src 'self'", "script-src 'self' 'unsafe-eval'", "connect-src 'self' https:",
    "frame-src 'self' http: https:", "font-src 'self' https: data:",
    "media-src 'self' https: blob:", "img-src 'self' https: data: blob:",
    "style-src 'self' 'unsafe-inline' https:",
    "frame-ancestors 'self' https://alexya.ng https://www.alexya.ng https://alex.garden https://www.alex.garden",
  ]) assert.ok(csp.includes(directive), directive);
  assert.equal(headers['x-frame-options'], undefined);
});

test('panel allows only four exact origins, handles PNA and requires heartbeat', async t => {
  const { base, state, logs } = await fixture(t);
  for (const origin of ['https://alexya.ng', 'https://www.alexya.ng', 'https://alex.garden', 'https://www.alex.garden']) {
    const result = await request(base, '/site-panel', { headers: { origin } });
    assert.equal(result.status, 200);
    assert.equal(result.headers['access-control-allow-origin'], origin);
    assert.equal(result.headers.vary, 'Origin');
    const { pages } = JSON.parse(result.body);
    assert.deepEqual(pages.map(p => p.label), ['Applications', 'Visits', 'Replays', 'Heatmaps', 'Live']);
    assert.equal(pages[0].url, 'https://visits.lan/websites/033ebf5f-a8ae-4acb-8698-36b0bda6868d?view=tag&date=90day');
    assert.deepEqual(pages.slice(1).map(p => new URL(p.url).pathname.split('/').at(-1)), ['sessions', 'replays', 'heatmaps', 'realtime']);
    assert.equal(new Set(pages.map(p => p.id)).size, 5);
  }
  for (const origin of [undefined, 'https://foreign.example', 'https://alexya.ng.evil.example', 'null']) {
    const result = await request(base, '/site-panel', { headers: origin ? { origin } : {} });
    assert.equal(result.status, 403);
    assert.equal(result.headers['access-control-allow-origin'], undefined);
  }
  const preflight = await request(base, '/site-panel', { method: 'OPTIONS', headers: { origin: 'https://alexya.ng', 'access-control-request-private-network': 'true' } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers['access-control-allow-private-network'], 'true');
  state.heartbeat = 500;
  assert.equal((await request(base, '/site-panel', { headers: { origin: 'https://alexya.ng' } })).status, 503);
  assert.equal(state.logins, 0);
  assert.deepEqual(logs, ['visits gateway: heartbeat failed']);
});

test('refreshes on 401 once, including POST body, with no token returned or logged', async t => {
  const { base, state, logs } = await fixture(t);
  assert.equal((await request(base, '/api/data', { headers: same })).status, 200);
  state.expired = true;
  const result = await request(base, '/api/auth/verify', { method: 'POST', headers: same, body: '{"hello":"world"}' });
  assert.equal(result.status, 200);
  assert.equal(JSON.parse(result.body).bytes, 17);
  assert.equal(state.logins, 2);
  assert.ok(!JSON.stringify(result).includes(secret));
  const verifyRequests = state.requests.filter(r => r.url === '/api/auth/verify');
  assert.equal(verifyRequests.length, 2);
  assert.equal(verifyRequests[0].bytes, verifyRequests[1].bytes);
  state.force401 = true;
  const denied = await request(base, '/api/data', { headers: same });
  assert.equal(denied.status, 401);
  assert.equal(state.logins, 3);
  assert.deepEqual(logs, []);
});

test('concurrent first requests share a login', async t => {
  const { base, state } = await fixture(t);
  const results = await Promise.all(Array.from({ length: 8 }, () => request(base, '/api/data', { headers: same })));
  assert.ok(results.every(r => r.status === 200));
  assert.equal(state.logins, 1);
});

test('blocks credential routes and collection; redirects root, login and logout', async t => {
  const { base, state } = await fixture(t);
  for (const path of ['/api/auth/login', '/api/auth/sso', '/api/auth/sso/', '/api/auth/%73so', '/api/2fa/verify', '/api/me/password', '/api/share/slug', '/api/send', '/api/record']) {
    const result = await request(base, path, { method: 'POST', headers: same });
    assert.equal(result.status, 404, path);
    assert.ok(!JSON.stringify(result).includes(secret));
  }
  for (const path of ['/', '/login', '/logout', '/login?next=/bad']) {
    const result = await request(base, path);
    assert.equal(result.status, 302);
    assert.match(result.headers.location, /\?view=tag&date=90day$/);
  }
  assert.equal(state.requests.length, 0);
});

test('upstream failure yields a short 502; panel failure yields 503', async t => {
  const { base, upstream, logs } = await fixture(t);
  assert.equal((await request(base, '/api/data', { headers: same })).status, 200);
  upstream.closeAllConnections();
  await new Promise(resolve => upstream.close(resolve));
  const result = await request(base, '/api/data', { headers: same });
  assert.equal(result.status, 502);
  assert.equal(result.body, 'Dashboard temporarily unavailable.\n');
  assert.equal((await request(base, '/site-panel', { headers: { origin: 'https://alexya.ng' } })).status, 503);
  assert.deepEqual(logs, ['visits gateway: upstream request failed', 'visits gateway: heartbeat failed']);
});

test('login failure never forwards upstream response or secrets', async t => {
  const { base, state, logs } = await fixture(t);
  state.loginStatus = 403;
  const result = await request(base, '/api/data', { headers: same });
  assert.equal(result.status, 502);
  assert.ok(!JSON.stringify(result).includes(secret));
  assert.deepEqual(logs, ['visits gateway: upstream request failed']);
});

test('streams large bodies both ways and survives a client abort', async t => {
  const { base } = await fixture(t);
  const large = await request(base, '/api/large', { headers: same });
  assert.equal(large.status, 200);
  assert.equal(large.body.length, 10 * 1024 * 1024);
  assert.equal(large.body, 'x'.repeat(10 * 1024 * 1024));
  const upload = await request(base, '/api/upload', { method: 'POST', headers: same, body: Buffer.alloc(12 * 1024 * 1024, 'y') });
  assert.equal(upload.status, 200);
  assert.equal(JSON.parse(upload.body).bytes, 12 * 1024 * 1024);
  await new Promise(resolve => {
    const req = http.get(`${base}/api/large`, { headers: same }, res => {
      res.once('data', () => { res.destroy(); resolve(); });
    });
    req.on('error', resolve);
  });
  assert.equal((await request(base, '/api/data', { headers: same })).status, 200);
});

test('survives an aborted upload', async t => {
  const { base } = await fixture(t);
  await new Promise(resolve => {
    const req = http.request(`${base}/api/upload`, {
      method: 'POST', headers: { ...same, 'content-length': 1024 * 1024 },
    });
    req.on('error', () => {});
    req.write(Buffer.alloc(65536), () => { req.destroy(); resolve(); });
  });
  assert.equal((await request(base, '/api/data', { headers: same })).status, 200);
});

test('password is mandatory with a clear startup failure', () => {
  assert.throws(() => createGateway({}), /UMAMI_PASSWORD is required/);
  const child = spawnSync(process.execPath, ['services/visits/gateway.mjs'], { env: { ...process.env, UMAMI_PASSWORD: '' }, encoding: 'utf8' });
  assert.equal(child.status, 1);
  assert.equal(child.stderr.trim(), 'UMAMI_PASSWORD is required');
});
