// LUCID same-origin proxy. Modern Netlify Function signature + native config.rateLimit.
// Secrets are Netlify Function environment variables only; never logged or returned.
const ALLOWED_HOSTS = new Set(
  String(process.env.LUCID_ALLOWED_HOSTS || 'portfolio-redesign--yanxihe-desgin.netlify.app')
    .split(',').map(v => v.trim()).filter(Boolean)
);
const ALLOWED_UPSTREAM = 'https://lucid-api-qnf9.onrender.com';
const ALLOWED_ROUTES = new Set(['/api/lucid/config', '/api/lucid/clarifications', '/api/lucid/decision-options']);
const PREPARE_PATH = '/api/lucid/prepare';
const ALLOWED_FIELDS = {
  '/api/lucid/clarifications': ['requestID', 'original', 'phase', 'question', 'reply'],
  '/api/lucid/decision-options': ['requestID', 'original'],
};
const MAX_BODY = 24000;
const MAX_ORIGINAL = 1200;
const RELEASE = '20261208-ai-config-2';
const UPSTREAM_TIMEOUT_MS = 30000;

// Non-finite or non-positive env values must not degrade into setTimeout(0).
const prepareTimeoutMs = () => {
  const raw = Number(process.env.LUCID_PREPARE_TIMEOUT_MS);
  const ms = Number.isFinite(raw) && raw > 0 ? raw : 5000;
  return Math.min(8000, Math.max(500, ms));
};

// Monotonic clock for stage timing. Never used for business logic.
const now = () => { try { return Number(process.hrtime.bigint()) / 1e6; } catch { return Date.now(); } };
// Opaque correlation id: random only, never derived from request content.
const opaqueId = () => { try { return globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 16); } catch { return Math.random().toString(16).slice(2, 18); } };
// Logging must never affect the response. Fields are limited on purpose:
// opaque id + stage + milliseconds + status + cumulative flag.
// No body, query, auth or upstream payload is ever logged.
//   ms with cum=true  -> time from request start to this point (cumulative)
//   ms with cum=false -> time spent in this stage only (independent)
function logStage(id, stage, ms, status, cumulative) {
  try {
    if (process.env.LUCID_PROXY_LOG === 'off') return;
    console.log(JSON.stringify({ evt: 'lucid_proxy_stage', id, stage, ms, status, cum: Boolean(cumulative) }));
  } catch { /* logging is best-effort and must never break the response */ }
}

const json = (status, value) => new Response(JSON.stringify(value), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
});
const backend = () => String(process.env.LUCID_BACKEND_URL || '').replace(/\/+$/, '');
const enabled = () => process.env.LUCID_PROXY_ENABLED === 'true';
const tokenPresent = () => (process.env.LUCID_ACCESS_TOKEN || '').length >= 32;
const backendMatches = () => backend() === ALLOWED_UPSTREAM;
const configured = () => Boolean(enabled() && tokenPresent() && backendMatches());
const failureReason = () => backendMatches() ? (enabled() ? (tokenPresent() ? undefined : 'credential_unavailable') : 'proxy_not_enabled') : 'backend_url_mismatch';
const publicConfig = () => ({
  release: RELEASE,
  configured: configured(),
  service: String(process.env.AI_PROVIDER_NAME || 'LUCID API'),
  model: String(process.env.AI_MODEL || '\u7531\u670d\u52a1\u7aef\u63d0\u4f9b'),
  backendAddress: backendMatches() ? new URL(ALLOWED_UPSTREAM).hostname : '',
  reason: configured() ? undefined : failureReason(),
});
function allowedHost(request) {
  try { return ALLOWED_HOSTS.has(new URL(request.url).hostname); } catch { return false; }
}
function validateBody(path, body) {
  const allowed = ALLOWED_FIELDS[path];
  if (!allowed || !body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => !allowed.includes(k))) return false;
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

// Warm-up only. Fixed upstream path, GET, no body/query passthrough, no credentials,
// bounded wait, and the upstream body is discarded. Success here does NOT mean the
// model is ready. No retry: a failed warm-up is reported once and dropped.
async function handlePrepare(request, id, startedAt) {
  if (request.method !== 'GET') { logStage(id, 'prepare_method', Math.round(now() - startedAt), 405, true); return json(405, { error: 'method_not_allowed' }); }
  if (!allowedHost(request)) { logStage(id, 'prepare_host', Math.round(now() - startedAt), 403, true); return json(403, { error: 'host_not_allowed' }); }
  if (!configured()) { logStage(id, 'prepare_disabled', Math.round(now() - startedAt), 503, true); return json(503, { error: failureReason() || 'not_configured' }); }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), prepareTimeoutMs());
  const upstreamAt = now();
  try {
    const upstream = await fetch(ALLOWED_UPSTREAM + '/health', { method: 'GET', redirect: 'error', cache: 'no-store', signal: controller.signal });
    logStage(id, 'prepare_headers', Math.round(now() - upstreamAt), upstream.status, false);
    if (!upstream.ok) {
      logStage(id, 'prepare_total', Math.round(now() - startedAt), 502, true);
      return json(502, { error: 'prepare_failed' });
    }
    const bodyAt = now();
    try {
      await upstream.arrayBuffer();
    } catch {
      // A stalled or broken body read must fail, not be reported as success.
      logStage(id, 'prepare_body', Math.round(now() - bodyAt), 'read_error', false);
      logStage(id, 'prepare_total', Math.round(now() - startedAt), 502, true);
      return json(502, { error: 'prepare_failed' });
    }
    logStage(id, 'prepare_body', Math.round(now() - bodyAt), upstream.status, false);
    logStage(id, 'prepare_total', Math.round(now() - startedAt), upstream.status, true);
    return json(200, { ok: true });
  } catch {
    const timedOut = controller.signal.aborted;
    const status = timedOut ? 504 : 502;
    logStage(id, 'prepare_upstream', Math.round(now() - upstreamAt), timedOut ? 'timeout' : 'network_error', false);
    logStage(id, 'prepare_total', Math.round(now() - startedAt), status, true);
    return json(status, { error: timedOut ? 'prepare_timeout' : 'prepare_failed' });
  } finally { clearTimeout(timer); }
}

export default async (request) => {
  const startedAt = now();
  const id = opaqueId();
  const url = new URL(request.url);
  if (url.pathname === '/api/lucid/config') return json(200, publicConfig());
  if (url.pathname === PREPARE_PATH) return handlePrepare(request, id, startedAt);
  if (!ALLOWED_ROUTES.has(url.pathname)) return json(404, { error: 'not_found' });
  if (!allowedHost(request)) return json(403, { error: 'host_not_allowed' });
  if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  const route = url.pathname.split('/').pop();
  if (!configured()) { logStage(id, 'request_rejected', Math.round(now() - startedAt), 503, true); return json(503, { error: failureReason() || 'not_configured' }); }
  let text;
  try {
    text = await request.text();
  } catch {
    // A body that cannot be read is a controlled failure, not an unhandled rejection.
    logStage(id, 'receive', Math.round(now() - startedAt), 'read_error', true);
    logStage(id, 'total', Math.round(now() - startedAt), 502, true);
    return json(502, { error: 'request_unreadable' });
  }
  logStage(id, 'receive', Math.round(now() - startedAt), 0, true);
  if (Buffer.byteLength(text, 'utf8') > MAX_BODY) { logStage(id, 'validate', Math.round(now() - startedAt), 413, true); return json(413, { error: 'input_too_large' }); }
  let body;
  try { body = JSON.parse(text); } catch { logStage(id, 'validate', Math.round(now() - startedAt), 400, true); return json(400, { error: 'invalid_json' }); }
  if (!validateBody(url.pathname, body)) { logStage(id, 'validate', Math.round(now() - startedAt), 400, true); return json(400, { error: 'invalid_request' }); }
  logStage(id, 'validate', Math.round(now() - startedAt), 0, true);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  const upstreamAt = now();
  try {
    const upstream = await fetch(ALLOWED_UPSTREAM + '/v1/' + route, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.LUCID_ACCESS_TOKEN },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: controller.signal,
    });
    logStage(id, 'upstream_headers', Math.round(now() - upstreamAt), upstream.status, false);
    const bodyAt = now();
    const responseText = await upstream.text();
    logStage(id, 'upstream_body', Math.round(now() - bodyAt), upstream.status, false);
    logStage(id, 'total', Math.round(now() - startedAt), upstream.status, true);
    if (upstream.status >= 400) {
      let code = 'upstream_error';
      try { const parsed = JSON.parse(responseText); if (parsed && ['invalid_request','invalid_json','input_too_large','request_id_conflict','limit_reached','provider_unavailable','provider_timeout','not_configured','unauthorized'].includes(parsed.error)) code = parsed.error; } catch { /* fixed fallback */ }
      return json(upstream.status, { error: code });
    }
    return new Response(responseText, { status: upstream.status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
  } catch {
    const timedOut = controller.signal.aborted;
    logStage(id, 'upstream_error', Math.round(now() - upstreamAt), timedOut ? 'timeout' : 'network_error', false);
    logStage(id, 'total', Math.round(now() - startedAt), 504, true);
    return json(504, { error: 'proxy_timeout' });
  }
  finally { clearTimeout(timer); }
};

// Code-based rate limit: all plans support this; 6 requests per IP+domain per 60s.
// config + prepare + both POST routes share this single budget on purpose:
// the warm-up does not get a separate bucket.
export const config = {
  path: ['/api/lucid/config', '/api/lucid/prepare', '/api/lucid/clarifications', '/api/lucid/decision-options'],
  rateLimit: {
    windowLimit: 6,
    windowSize: 60,
    aggregateBy: ['ip', 'domain'],
  },
};
