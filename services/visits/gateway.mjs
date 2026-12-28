import http from 'node:http';
import https from 'node:https';
import { pathToFileURL } from 'node:url';

const productionOrigins = ['https://alexya.ng', 'https://www.alexya.ng', 'https://alex.garden', 'https://www.alex.garden'];
const fallbackCsp = "default-src 'self'; img-src 'self' https: data: blob:; script-src 'self' 'unsafe-eval' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self' https:; frame-src 'self' http: https:;";
const hopHeaders = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']);

function cleanHeaders(headers) {
  const blocked = new Set([...hopHeaders, ...(headers.connection || '').split(',').map(s => s.trim().toLowerCase())]);
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !blocked.has(name)));
}

export function createGateway(env = process.env, log = line => console.error(line)) {
  if (!env.UMAMI_PASSWORD) throw new Error('UMAMI_PASSWORD is required');
  const upstream = new URL(env.UPSTREAM || 'http://127.0.0.1:28795');
  const publicOrigin = new URL(env.PUBLIC_ORIGIN || 'https://visits.lan').origin;
  const origins = (env.PANEL_ORIGINS || productionOrigins.join(',')).split(/[\s,]+/).filter(Boolean).map(s => new URL(s).origin);
  const website = encodeURIComponent(env.WEBSITE_ID || '033ebf5f-a8ae-4acb-8698-36b0bda6868d');
  const base = `${publicOrigin}/websites/${website}`;
  const pages = [
    { id: 'applications', label: 'Applications', url: `${base}?view=tag&date=90day` },
    { id: 'visits', label: 'Visits', url: `${base}/sessions?date=90day` },
    { id: 'replays', label: 'Replays', url: `${base}/replays?date=90day` },
    { id: 'heatmaps', label: 'Heatmaps', url: `${base}/heatmaps?date=90day` },
    { id: 'live', label: 'Live', url: `${base}/realtime` },
  ];
  const transport = upstream.protocol === 'https:' ? https : http;
  let token;
  let loginPromise;

  function csp(original = fallbackCsp) {
    const rules = new Map(original.split(';').map(s => s.trim()).filter(Boolean).map(s => {
      const [name, ...values] = s.split(/\s+/);
      return [name, values.join(' ')];
    }));
    rules.set('frame-ancestors', `'self' ${origins.join(' ')}`);
    rules.set('font-src', "'self' https: data:");
    rules.set('media-src', "'self' https: blob:");
    rules.set('img-src', "'self' https: data: blob:");
    rules.set('style-src', "'self' 'unsafe-inline' https:");
    return [...rules].map(([name, value]) => `${name} ${value}`).join('; ') + ';';
  }

  async function login(stale) {
    if (token && token !== stale) return token;
    if (!loginPromise) {
      loginPromise = (async () => {
        const response = await fetch(new URL('/api/auth/login', upstream), {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ username: env.UMAMI_USER || 'admin', password: env.UMAMI_PASSWORD }),
        });
        if (!response.ok) { await response.body?.cancel(); throw new Error('login'); }
        const data = await response.json();
        if (typeof data.token !== 'string' || !data.token || data.requiresTwoFactor) throw new Error('login');
        token = data.token;
        return token;
      })().finally(() => { loginPromise = undefined; });
    }
    return loginPromise;
  }

  return http.createServer(async (req, res) => {
    let active;
    let incoming;
    let failed = false;
    const abort = () => { active?.destroy(); incoming?.destroy(); };
    req.once('aborted', abort);
    req.once('error', abort);
    res.once('close', () => { if (!res.writableFinished) abort(); });
    const reply = (status, body, headers = {}) => {
      req.resume();
      if (res.destroyed) return;
      res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...headers, 'referrer-policy': 'no-referrer' });
      res.end(body);
    };
    const failure = () => {
      if (failed || res.destroyed || req.aborted) return;
      failed = true;
      abort();
      log('visits gateway: upstream request failed');
      if (res.headersSent) res.destroy();
      else reply(502, 'Dashboard temporarily unavailable.\n');
    };
    try {
      let url;
      let path;
      try {
        // Validate the raw path before URL parsing can erase dot segments or backslashes.
        if (!req.url.startsWith('/') || req.url.includes('#')) throw new Error('path');
        const rawPath = req.url.split('?')[0];
        const decoded = decodeURIComponent(rawPath);
        if ([rawPath, decoded].some(value => /\\|\/\/|[\u0000-\u0020\u007f]/.test(value) ||
            value.split('/').some(segment => segment === '.' || segment === '..'))) throw new Error('path');
        // Umami rewrites team-prefixed routes. Apply its routing before any policy check.
        path = decoded;
        while (/^\/teams\/[^/]+(?:\/|$)/i.test(path)) path = path.replace(/^\/teams\/[^/]+/i, '') || '/';
        path = path.replace(/\/$/, '') || '/';
        if (/^\/api(?:\/|%|$)/i.test(path) && rawPath.includes('%')) throw new Error('path');
        url = new URL(req.url, publicOrigin);
        url.pathname = path;
        path = url.pathname.toLowerCase();
      } catch { return reply(400, 'Bad request\n'); }
      const sameOrigin = req.headers['sec-fetch-site'] === 'same-origin' &&
        (!req.headers.origin || req.headers.origin === publicOrigin);
      if (path === '/site-panel') {
        const origin = req.headers.origin;
        if (!origins.includes(origin)) return reply(403, 'Forbidden\n', { vary: 'Origin' });
        const cors = { 'access-control-allow-origin': origin, vary: 'Origin', 'access-control-allow-methods': 'GET, OPTIONS' };
        if (req.method === 'OPTIONS') {
          if (req.headers['access-control-request-private-network'] === 'true') cors['access-control-allow-private-network'] = 'true';
          return reply(204, '', cors);
        }
        if (req.method !== 'GET') return reply(405, 'Method not allowed\n', cors);
        try {
          const heartbeat = await fetch(new URL('/api/heartbeat', upstream), { redirect: 'error', signal: AbortSignal.timeout(5000) });
          await heartbeat.body?.cancel();
          if (!heartbeat.ok) { log('visits gateway: heartbeat failed'); return reply(503, 'Dashboard unavailable\n', cors); }
        } catch { log('visits gateway: heartbeat failed'); return reply(503, 'Dashboard unavailable\n', cors); }
        return reply(200, JSON.stringify({ pages }), { ...cors, 'content-type': 'application/json' });
      }
      if (!['GET', 'HEAD'].includes(req.method) && !sameOrigin) return reply(403, 'Forbidden\n');
      if (['/', '/login', '/logout'].includes(path)) return reply(302, '', { location: pages[0].url });
      if (/^\/api\/(send|record)(\/|$)/.test(path)) return reply(404, 'Not found\n');
      // These routes mint credentials. Verify is the sole auth route needed by the UI.
      if ((/^\/api\/auth(?:\/|$)/.test(path) && path !== '/api/auth/verify') ||
          /^\/api\/2fa(?:\/|$)/.test(path) || path === '/api/me/password' ||
          /^\/api\/me\/api-keys(?:\/|$)/.test(path) || /^\/api\/share(?:\/|$)/.test(path)) {
        return reply(404, 'Not found\n');
      }
      const signed = path.startsWith('/api/') && sameOrigin;
      const headers = cleanHeaders(req.headers);
      delete headers.authorization;
      delete headers.cookie;
      headers.host = upstream.host;
      let body;
      if (signed) {
        const limit = 1024 * 1024;
        if (Number(req.headers['content-length']) > limit) return reply(413, 'Request body too large\n');
        body = await new Promise((resolve, reject) => {
          const chunks = [];
          let size = 0;
          const cleanup = () => {
            req.off('data', data);
            req.off('end', end);
            req.off('error', error);
            req.off('aborted', aborted);
          };
          const data = chunk => {
            size += chunk.length;
            if (size > limit) { cleanup(); resolve(null); }
            else chunks.push(chunk);
          };
          const end = () => { cleanup(); resolve(Buffer.concat(chunks)); };
          const error = err => { cleanup(); reject(err); };
          const aborted = () => error(new Error('client aborted'));
          req.on('data', data).once('end', end).once('error', error).once('aborted', aborted);
        });
        if (body === null) return reply(413, 'Request body too large\n');
        headers['content-length'] = String(body.length);
        headers.authorization = `Bearer ${await login()}`;
      }
      if (res.destroyed || req.aborted) return;

      const proxy = (retry = false) => {
        let abandoned = false;
        const outgoing = transport.request({
          protocol: upstream.protocol, hostname: upstream.hostname, port: upstream.port,
          method: req.method, path: url.pathname + url.search, headers,
        }, async upstreamResponse => {
          incoming = upstreamResponse;
          upstreamResponse.on('error', () => { if (!abandoned) failure(); });
          if (signed && upstreamResponse.statusCode === 401 && !retry) {
            // The peer may close without reading any of the body. Suppress errors
            // from this attempt and release its socket before starting another.
            abandoned = true;
            outgoing.setTimeout(0);
            upstreamResponse.destroy();
            outgoing.destroy();
            try {
              const stale = headers.authorization.slice(7);
              headers.authorization = `Bearer ${await login(stale)}`;
              if (!res.destroyed && !req.aborted) proxy(true);
            } catch { failure(); }
            return;
          }
          const responseHeaders = cleanHeaders(upstreamResponse.headers);
          for (const name of Object.keys(responseHeaders)) {
            if (name.startsWith('access-control-') || ['x-frame-options', 'set-cookie', 'content-security-policy-report-only'].includes(name)) delete responseHeaders[name];
          }
          responseHeaders['content-security-policy'] = csp(responseHeaders['content-security-policy']);
          responseHeaders['referrer-policy'] = 'no-referrer';
          if (!(req.method === 'GET' && path.startsWith('/_next/static/'))) {
            responseHeaders['cache-control'] = 'no-store';
            // Caches must never reuse a signed response for a cross-site request.
            responseHeaders.vary = [responseHeaders.vary, 'Sec-Fetch-Site', 'Origin'].filter(Boolean).join(', ');
          }
          res.writeHead(upstreamResponse.statusCode, responseHeaders);
          upstreamResponse.pipe(res);
        });
        active = outgoing;
        outgoing.setTimeout(30000, () => outgoing.destroy(new Error('timeout')));
        outgoing.on('error', () => { if (!abandoned) failure(); });
        if (signed) outgoing.end(body);
        else req.pipe(outgoing);
      };
      proxy();
    } catch { failure(); }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const server = createGateway();
    server.on('error', () => { console.error('visits gateway: could not listen'); process.exitCode = 1; });
    server.listen(Number(process.env.PORT || 28796), process.env.HOST || '127.0.0.1');
  } catch (error) {
    console.error(error.message === 'UMAMI_PASSWORD is required' ? error.message : 'visits gateway: invalid configuration');
    process.exitCode = 1;
  }
}
