// LUCID same-origin proxy for Netlify Functions.
// Secrets stay in Netlify Function environment variables. Never log request bodies or tokens.
const ALLOWED_ROUTES = {
  '/api/lucid/config': 'config',
  '/api/lucid/clarifications': 'clarifications',
  '/api/lucid/decision-options': 'decision-options',
};
const ALLOWED_FIELDS = {
  clarifications: ['requestID', 'original', 'phase', 'question', 'reply'],
  'decision-options': ['requestID', 'original'],
};
const MAX_BODY = 24000;
const MAX_ORIGINAL = 1200;

function json(statusCode, value) {
  return { statusCode, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }, body: JSON.stringify(value) };
}
function safeHost(value) { try { return new URL(value).hostname || ''; } catch { return ''; } }
function backendBase() { return String(process.env.LUCID_BACKEND_URL || '').replace(/\/+$/, ''); }
function configured() {
  const url = process.env.LUCID_BACKEND_URL || '';
  const token = process.env.LUCID_ACCESS_TOKEN || '';
  try {
    const parsed = new URL(url);
    const loopback = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(parsed.hostname);
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback)) return false;
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return false;
    return Boolean(token.length >= 32 && process.env.LUCID_PROXY_ENABLED === 'true');
  } catch { return false; }
}
function routeFor(event) {
  const raw = String(event.path || '/');
  const path = raw.replace(/^\/.netlify\/functions\/lucid-proxy/, '') || '/';
  return path;
}
function publicConfig() {
  return {
    configured: configured(),
    service: String(process.env.AI_PROVIDER_NAME || '未配置'),
    model: String(process.env.AI_MODEL || '未配置'),
    backendAddress: safeHost(process.env.LUCID_BACKEND_URL || ''),
    reason: configured() ? undefined : 'proxy_not_enabled_or_missing_server_credentials',
  };
}
function validateBody(route, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const allowed = ALLOWED_FIELDS[route];
  if (!allowed || Object.keys(body).some(k => !allowed.includes(k))) return false;
  if (typeof body.requestID !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(body.requestID)) return false;
  if (typeof body.original !== 'string' || !body.original.trim() || body.original.length > MAX_ORIGINAL) return false;
  if (route === 'clarifications') {
    if (body.phase !== 'initial' && body.phase !== 'followup') return false;
    if (typeof body.question !== 'string' || typeof body.reply !== 'string') return false;
    if (body.phase === 'initial' && (body.question !== '' || body.reply !== '')) return false;
    if (body.phase === 'followup' && (!body.question.trim() || !body.reply.trim())) return false;
  }
  return true;
}
export async function handler(event) {
  const path = routeFor(event);
  if (path === '/api/lucid/config') return json(200, publicConfig());
  const route = ALLOWED_ROUTES[path];
  if (!route || route === 'config') return json(404, { error: 'not_found' });
  if (event.httpMethod !== 'POST') return json(405, { error: 'method_not_allowed' });
  if (!configured()) return json(503, { error: 'not_configured' });
  const size = Buffer.byteLength(event.body || '', 'utf8');
  if (size > MAX_BODY) return json(413, { error: 'input_too_large' });
  let body;
  try { body = JSON.parse(event.body || ''); } catch { return json(400, { error: 'invalid_json' }); }
  if (!validateBody(route, body)) return json(400, { error: 'invalid_request' });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const upstream = await fetch(backendBase() + '/v1/' + route, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.LUCID_ACCESS_TOKEN },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: controller.signal,
    });
    const text = await upstream.text();
    if (upstream.status >= 400) {
      let code = 'upstream_error';
      try { const parsed = JSON.parse(text); if (parsed && ['invalid_request','invalid_json','input_too_large','request_id_conflict','limit_reached','provider_unavailable','provider_timeout','not_configured','unauthorized'].includes(parsed.error)) code = parsed.error; } catch { /* fixed fallback */ }
      return json(upstream.status, { error: code });
    }
    return { statusCode: upstream.status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }, body: text };
  } catch { return json(504, { error: 'proxy_timeout' }); }
  finally { clearTimeout(timer); }
}
