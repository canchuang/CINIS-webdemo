// Local preview gateway for the independent LUCID preview build.
//
// It serves nothing by itself: `configurePreviewServer` (below) installs this
// middleware in front of Vite's static handler for `/lucid/`. The only thing it
// adds is the four same-origin API paths the app already uses, forwarded to the
// fixed, public Netlify relay. No token, no user header, no query, no redirect,
// no retry.
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export const PREVIEW_UPSTREAM = 'https://portfolio-redesign--yanxihe-desgin.netlify.app';

const ALLOWED_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const GET_ROUTES = new Set(['/api/lucid/config', '/api/lucid/prepare']);
const POST_ROUTES = new Set(['/api/lucid/clarifications', '/api/lucid/decision-options']);
const ALLOWED_FIELDS = {
  '/api/lucid/clarifications': ['requestID', 'original', 'phase', 'question', 'reply'],
  '/api/lucid/decision-options': ['requestID', 'original'],
};
const MAX_BODY_BYTES = 24000;
const MAX_ORIGINAL = 1200;
const UPSTREAM_ERROR_CODES = new Set([
  'invalid_request', 'invalid_json', 'input_too_large', 'request_id_conflict',
  'limit_reached', 'provider_unavailable', 'provider_timeout', 'not_configured',
  'unauthorized', 'upstream_error', 'proxy_timeout', 'invalid_model_result',
]);

function sendJson(res, status, value) {
  if (res.headersSent || res.writableEnded) return;
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(JSON.stringify(value));
}

function hostAllowed(hostHeader) {
  const raw = String(hostHeader || '').trim().toLowerCase();
  if (!raw) return false;
  let hostname;
  try { hostname = new URL('http://' + raw).hostname.toLowerCase(); } catch { return false; }
  return ALLOWED_HOSTNAMES.has(hostname);
}

function sameOriginPost(req) {
  const site = req.headers['sec-fetch-site'];
  if (typeof site === 'string' && site !== 'same-origin' && site !== 'none') return false;
  const origin = req.headers.origin;
  if (origin) {
    try {
      const o = new URL(origin);
      if (o.protocol !== 'http:') return false;
      if (o.host.toLowerCase() !== String(req.headers.host || '').toLowerCase()) return false;
    } catch { return false; }
  }
  return true;
}

function validateBody(path, body) {
  const allowed = ALLOWED_FIELDS[path];
  if (!allowed || !body || typeof body !== 'object' || Array.isArray(body)) return false;
  if (Object.keys(body).some(k => !allowed.includes(k))) return false;
  if (typeof body.requestID !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(body.requestID)) return false;
  if (typeof body.original !== 'string' || !body.original.trim() || body.original.length > MAX_ORIGINAL) return false;
  if (path === '/api/lucid/clarifications') {
    if (body.phase !== 'initial' && body.phase !== 'followup') return false;
    if (typeof body.question !== 'string' || typeof body.reply !== 'string') return false;
    if (body.phase === 'initial' && (body.question !== '' || body.reply !== '')) return false;
    if (body.phase === 'followup' && (!body.question.trim() || !body.reply.trim())) return false;
  }
  return true;
}

function readBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolveBody, reject) => {
    const chunks = []; let bytes = 0; let tooLarge = false;
    req.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > limit) { tooLarge = true; chunks.length = 0; return; }
      if (!tooLarge) chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) reject(Object.assign(new Error('too_large'), { code: 'too_large' }));
      else resolveBody(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', () => reject(Object.assign(new Error('read_error'), { code: 'read_error' })));
  });
}

// Only the fields the page actually reads; never echo the relay's other details.
function publicConfig(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  return {
    configured: body.configured === true,
    service: typeof body.service === 'string' ? body.service : '',
    model: typeof body.model === 'string' ? body.model : '',
  };
}

function safeUpstreamError(status, text) {
  let code = 'upstream_error';
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed.error === 'string' && UPSTREAM_ERROR_CODES.has(parsed.error)) code = parsed.error;
    else if (status === 429) code = 'limit_reached';
    else if (status === 401 || status === 403) code = 'unauthorized';
  } catch { /* fixed fallback */ }
  return code;
}

/**
 * Build a connect-style middleware `(req, res, next)`.
 * `options.fetchImpl` / `options.upstream` let tests use a fake transport.
 */
export function createPreviewApiMiddleware(options = {}) {
  const upstream = String(options.upstream || PREVIEW_UPSTREAM).replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl || ((url, init) => fetch(url, init));
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 30000;
  const log = typeof options.log === 'function' ? options.log : () => {};

  return async function lucidPreviewApi(req, res, next) {
    let url;
    try { url = new URL(req.url || '/', 'http://127.0.0.1'); } catch { return sendJson(res, 400, { error: 'bad_request' }); }
    const pathname = url.pathname;

    if (!pathname.startsWith('/api/')) { if (typeof next === 'function') return next(); return sendJson(res, 404, { error: 'not_found' }); }

    if (!hostAllowed(req.headers.host)) return sendJson(res, 403, { error: 'host_not_allowed' });
    if (url.search !== '') return sendJson(res, 400, { error: 'invalid_query' });

    const isGet = GET_ROUTES.has(pathname);
    const isPost = POST_ROUTES.has(pathname);
    if (!isGet && !isPost) return sendJson(res, 404, { error: 'not_found' });

    const method = String(req.method || '').toUpperCase();
    if (isGet && method !== 'GET') return sendJson(res, 405, { error: 'method_not_allowed' });
    if (isPost && method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
    if (isPost && !sameOriginPost(req)) return sendJson(res, 403, { error: 'cross_site_request' });

    let forwardBody;
    if (isPost) {
      const ct = String(req.headers['content-type'] || '').toLowerCase();
      if (!/^application\/json(?:\s*;|$)/.test(ct)) return sendJson(res, 415, { error: 'json_required' });
      let text;
      try { text = await readBody(req); } catch (error) {
        if (error && error.code === 'too_large') return sendJson(res, 413, { error: 'input_too_large' });
        return sendJson(res, 400, { error: 'invalid_request' });
      }
      let parsed;
      try { parsed = JSON.parse(text); } catch { return sendJson(res, 400, { error: 'invalid_json' }); }
      if (!validateBody(pathname, parsed)) return sendJson(res, 400, { error: 'invalid_request' });
      forwardBody = JSON.stringify(parsed);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
    const onClose = () => { if (!res.writableEnded) { try { controller.abort(); } catch { /* ignore */ } } };
    res.on('close', onClose);
    const started = Date.now();
    try {
      const headers = isPost ? { 'content-type': 'application/json', accept: 'application/json' } : { accept: 'application/json' };
      const upstreamRes = await fetchImpl(upstream + pathname, {
        method,
        headers,
        body: forwardBody,
        redirect: 'error',
        signal: controller.signal,
      });
      const text = await upstreamRes.text();
      log('upstream', method, pathname, upstreamRes.status, Date.now() - started);

      if (upstreamRes.status >= 400) return sendJson(res, upstreamRes.status, { error: safeUpstreamError(upstreamRes.status, text) });

      let parsedBody;
      try { parsedBody = JSON.parse(text); } catch { return sendJson(res, 502, { error: 'invalid_upstream_response' }); }
      if (pathname === '/api/lucid/config') {
        const cfg = publicConfig(parsedBody);
        if (!cfg) return sendJson(res, 502, { error: 'invalid_upstream_response' });
        return sendJson(res, 200, cfg);
      }
      // Success: pass the validated JSON through with no-store.
      res.writeHead(upstreamRes.status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      res.end(text);
    } catch {
      if (controller.signal.aborted) return sendJson(res, 504, { error: 'proxy_timeout' });
      return sendJson(res, 502, { error: 'upstream_unavailable' });
    } finally {
      clearTimeout(timer);
      res.off('close', onClose);
    }
  };
}

export async function startLucidPreview({ port = 4173, host = '127.0.0.1', strictPort = true } = {}) {
  const { preview } = await import('vite');
  const root = fileURLToPath(new URL('..', import.meta.url));
  const server = await preview({
    root,
    base: '/lucid/',
    preview: { host, port, strictPort },
    plugins: [{
      name: 'lucid-preview-api',
      configurePreviewServer(s) { s.middlewares.use(createPreviewApiMiddleware()); },
    }],
  });
  return server;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.LUCID_PREVIEW_PORT || process.argv[2] || 4173);
  const host = process.env.LUCID_PREVIEW_HOST || '127.0.0.1';
  startLucidPreview({ host, port, strictPort: true })
    .then(server => { server.printUrls?.(); console.log(`LUCID preview: http://${host}:${port}/lucid/  (relay: ${PREVIEW_UPSTREAM})`); })
    .catch(error => { console.error('LUCID preview failed to start:', error?.message || error); process.exitCode = 1; });
}
