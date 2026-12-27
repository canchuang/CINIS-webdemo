import { randomUUID } from 'node:crypto';
import {upstreamCredential} from '../credential.mjs'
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
const RELEASE = 'lucid-wake-1';
const UPSTREAM_TIMEOUT_MS = 30000;
const MAX_HEALTH_BYTES = 4096;
// Only these upstream error literals can reach clients or diagnostic logs.
const KNOWN_ERRORS = new Set([
  'invalid_request', 'invalid_json', 'input_too_large', 'request_id_conflict',
  'limit_reached', 'provider_unavailable', 'provider_timeout', 'not_configured',
  'unauthorized', 'invalid_model_result',
]);

// Non-finite or non-positive env values must not degrade into setTimeout(0).
const prepareTimeoutMs = () => {
  const raw = Number(process.env.LUCID_PREPARE_TIMEOUT_MS);
  const ms = Number.isFinite(raw) && raw > 0 ? raw : 18000;
  return Math.min(22000, Math.max(500, ms));
};

// Monotonic clock for stage timing. Never used for business logic.
const now = () => { try { return Number(process.hrtime.bigint()) / 1e6; } catch { return Date.now(); } };
// Opaque correlation id: random only, never derived from request content.
const opaqueId = () => randomUUID().replace(/-/g, '').slice(0, 16);
// Logging must never affect the response. Fields are limited on purpose:
// opaque id + stage + milliseconds + HTTP status or fixed code + cumulative flag.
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
const hasGateway = () => process.env.LUCID_GATEWAY_SECRET !== undefined;
const credentialReady = () => hasGateway() ? process.env.LUCID_GATEWAY_SECRET.length>=32 : tokenPresent()
const configured = () => Boolean(enabled() && credentialReady() && backendMatches());
const failureReason = () => backendMatches() ? (enabled() ? (credentialReady() ? undefined : 'credential_unavailable') : 'proxy_not_enabled') : 'backend_url_mismatch';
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

// Keep the same deadline through the final byte. For health, bound the decoded
// stream too: Content-Length may be absent, incorrect, or describe compressed bytes.
async function readUpstreamJson(upstream, signal, maxBytes = Infinity) {
  if (Number(upstream.headers.get('content-length')) > maxBytes) return { error: 'too_large' };
  if (!upstream.body) return { error: 'empty' };
  const reader = upstream.body.getReader();
  const chunks = [];
  let length = 0;
  const cancel = () => { reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      if (length + value.byteLength > maxBytes) {
        cancel();
        return { error: 'too_large' };
      }
      if (value.byteLength) chunks.push(value);
      length += value.byteLength;
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, length));
    return { value: JSON.parse(text) };
  } catch { return { error: 'invalid_json' }; }
}

async function healthError(upstream, signal) {
  if (upstream.status !== 200 || upstream.redirected) return 'health_http_error';
  const type = upstream.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (type !== 'application/json') return 'health_content_type';
  const { value, error } = await readUpstreamJson(upstream, signal, MAX_HEALTH_BYTES);
  if (error) return 'health_' + error;
  return value?.status === 'ok' ? null : 'health_not_ready';
}

// One unauthenticated, fixed-target GET. Success only confirms service health.
async function handlePrepare(request, id, startedAt) {
  if (request.method !== 'GET') { logStage(id, 'prepare_method', Math.round(now() - startedAt), 405, true); return json(405, { error: 'method_not_allowed' }); }
  if (!allowedHost(request)) { logStage(id, 'prepare_host', Math.round(now() - startedAt), 403, true); return json(403, { error: 'host_not_allowed' }); }
  if (!configured()) { logStage(id, 'prepare_disabled', Math.round(now() - startedAt), 503, true); return json(503, { error: failureReason() || 'not_configured' }); }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), prepareTimeoutMs());
  const upstreamAt = now();
  let bodyAt;
  try {
    const upstream = await fetch(ALLOWED_UPSTREAM + '/health', {
      method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store', signal: controller.signal,
    });
    logStage(id, 'prepare_headers', Math.round(now() - upstreamAt), upstream.status, false);
    bodyAt = now();
    const reason = await healthError(upstream, controller.signal);
    controller.signal.throwIfAborted();
    logStage(id, 'prepare_body', Math.round(now() - bodyAt), reason || upstream.status, false);
    if (reason) {
      // Stop a rejected response immediately, even if the body is still arriving.
      if (!upstream.bodyUsed) upstream.body?.cancel().catch(() => {});
      controller.abort();
      const code = [401,403,429].includes(upstream.status) ? upstream.status : 502;
      logStage(id, 'prepare_total', Math.round(now() - startedAt), code, true);
      return json(code, { error: code === 429 ? 'limit_reached' : 'prepare_failed' });
    }
    logStage(id, 'prepare_total', Math.round(now() - startedAt), upstream.status, true);
    return json(200, { ok: true });
  } catch {
    const timedOut = controller.signal.aborted;
    const status = timedOut ? 504 : 502;
    const stage = bodyAt === undefined ? 'prepare_upstream' : 'prepare_body';
    const reason = bodyAt === undefined ? 'network_error' : 'read_error';
    logStage(id, stage, Math.round(now() - (bodyAt ?? upstreamAt)), timedOut ? 'timeout' : reason, false);
    logStage(id, 'prepare_total', Math.round(now() - startedAt), status, true);
    return json(status, { error: timedOut ? 'prepare_timeout' : 'prepare_failed' });
  } finally { clearTimeout(timer); }
}

export default async (request, context) => {
  const id = opaqueId();
  const response = await handleRequest(request, context, id, now());
  response.headers.set('x-lucid-gateway-id', id);
  return response;
};

async function handleRequest(request, context, id, startedAt) {
  const url = new URL(request.url);
  if (url.pathname === '/api/lucid/config') {
    if(!allowedHost(request))return json(403,{error:'host_not_allowed'})
    if(request.method!=='GET')return json(405,{error:'method_not_allowed'})
    return json(200, publicConfig())
  }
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
  function upstreamFailure(status, error) {
    logStage(id, 'upstream_error', Math.round(now() - upstreamAt), error, false);
    logStage(id, 'total', Math.round(now() - startedAt), status, true);
    return json(status, { error });
  }
  try {
    const payload = JSON.stringify(body);
    let authorization;
    if (hasGateway()) {
      try { authorization = upstreamCredential(process.env.LUCID_GATEWAY_SECRET, context?.ip, route, payload); }
      catch { return upstreamFailure(503, 'credential_unavailable'); }
    } else {
      authorization = 'Bearer ' + process.env.LUCID_ACCESS_TOKEN;
    }
    const upstream = await fetch(ALLOWED_UPSTREAM + '/v1/' + route, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization },
      body: payload,
      redirect: 'error',
      signal: controller.signal,
    });
    logStage(id, 'upstream_headers', Math.round(now() - upstreamAt), upstream.status, false);
    const bodyAt = now();
    const { value: parsed, error } = await readUpstreamJson(upstream, controller.signal, 256000);
    controller.signal.throwIfAborted();
    logStage(id, 'upstream_body', Math.round(now() - bodyAt), upstream.status, false);
    // A platform error page can arrive with a 502 or even a 200. Never forward
    // arbitrary error messages, HTML, or an error envelope as a successful result.
    const errorStatus = upstream.status >= 400 ? upstream.status : 502;
    if (error) return upstreamFailure([401,403,429].includes(errorStatus) ? errorStatus : 502, 'upstream_non_json');
    if (!upstream.ok || upstream.redirected || !parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.hasOwn(parsed, 'error')) {
      const code = KNOWN_ERRORS.has(parsed?.error) ? parsed.error : 'upstream_error';
      return upstreamFailure(errorStatus, code);
    }
    // Keep only the public envelope belonging to this request. Client-side
    // semantic checks still apply to the result or options.
    const { requestID, provider, model, result, options } = parsed;
    const isDecision = route === 'decision-options';
    const validPayload = isDecision ? Array.isArray(options) : result && typeof result === 'object' && !Array.isArray(result);
    if (requestID !== body.requestID || typeof provider !== 'string' || typeof model !== 'string' || !validPayload) {
      return upstreamFailure(502, 'upstream_error');
    }
    logStage(id, 'total', Math.round(now() - startedAt), upstream.status, true);
    return json(upstream.status, isDecision ? { requestID, provider, model, options } : { requestID, provider, model, result });
  } catch {
    return controller.signal.aborted
      ? upstreamFailure(504, 'proxy_timeout')
      : upstreamFailure(502, 'proxy_network_error');
  }
  finally { clearTimeout(timer); }
}

// Read-only routes have a separate budget in lucid-status.mjs.
export const config = {
  path: ['/api/lucid/clarifications','/api/lucid/decision-options'],
  rateLimit: { windowLimit: 6, windowSize: 60, aggregateBy: ['ip','domain'] }
}
