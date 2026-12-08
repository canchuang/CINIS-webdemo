// LUCID same-origin proxy. Modern Netlify Function signature + native config.rateLimit.
// Secrets are Netlify Function environment variables only; never logged or returned.
const API_PREFIX = '/api/lucid';
const ALLOWED_HOSTS = new Set(
  String(process.env.LUCID_ALLOWED_HOSTS || 'portfolio-redesign--yanxihe-desgin.netlify.app')
    .split(',').map(v => v.trim()).filter(Boolean)
);
const ALLOWED_UPSTREAM = 'https://lucid-api-qnf9.onrender.com';
const ALLOWED_ROUTES = new Set(['/api/lucid/config', '/api/lucid/clarifications', '/api/lucid/decision-options']);
const ALLOWED_FIELDS = {
  '/api/lucid/clarifications': ['requestID', 'original', 'phase', 'question', 'reply'],
  '/api/lucid/decision-options': ['requestID', 'original'],
};
const MAX_BODY = 24000;
const MAX_ORIGINAL = 1200;

const json = (status, value) => new Response(JSON.stringify(value), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
});
const backend = () => String(process.env.LUCID_BACKEND_URL || '').replace(/\/+$/, '');
const configured = () => {
  const token = process.env.LUCID_ACCESS_TOKEN || '';
  return Boolean(
    process.env.LUCID_PROXY_ENABLED === 'true' &&
    backend() === ALLOWED_UPSTREAM &&
    token.length >= 32
  );
};
const publicConfig = () => ({
  configured: configured(),
  service: String(process.env.AI_PROVIDER_NAME || '未配置'),
  model: String(process.env.AI_MODEL || '未配置'),
  backendAddress: configured() ? new URL(ALLOWED_UPSTREAM).hostname : '',
  reason: configured() ? undefined : 'proxy_disabled_or_missing_server_credentials',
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
export default async (request) => {
  const url = new URL(request.url);
  if (url.pathname === '/api/lucid/config') return json(200, publicConfig());
  if (!ALLOWED_ROUTES.has(url.pathname)) return json(404, { error: 'not_found' });
  if (!allowedHost(request)) return json(403, { error: 'host_not_allowed' });
  if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  if (!configured()) return json(503, { error: 'not_configured' });
  const text = await request.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_BODY) return json(413, { error: 'input_too_large' });
  let body;
  try { body = JSON.parse(text); } catch { return json(400, { error: 'invalid_json' }); }
  if (!validateBody(url.pathname, body)) return json(400, { error: 'invalid_request' });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const upstream = await fetch(ALLOWED_UPSTREAM + '/v1/' + url.pathname.split('/').pop(), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.LUCID_ACCESS_TOKEN },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: controller.signal,
    });
    const responseText = await upstream.text();
    if (upstream.status >= 400) {
      let code = 'upstream_error';
      try { const parsed = JSON.parse(responseText); if (parsed && ['invalid_request','invalid_json','input_too_large','request_id_conflict','limit_reached','provider_unavailable','provider_timeout','not_configured','unauthorized'].includes(parsed.error)) code = parsed.error; } catch { /* fixed fallback */ }
      return json(upstream.status, { error: code });
    }
    return new Response(responseText, { status: upstream.status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
  } catch { return json(504, { error: 'proxy_timeout' }); }
  finally { clearTimeout(timer); }
};

// Code-based rate limit: all plans support this; 6 requests per IP+domain per 60s.
export const config = {
  path: ['/api/lucid/config', '/api/lucid/clarifications', '/api/lucid/decision-options'],
  rateLimit: {
    windowLimit: 6,
    windowSize: 60,
    aggregateBy: ['ip', 'domain'],
  },
};
