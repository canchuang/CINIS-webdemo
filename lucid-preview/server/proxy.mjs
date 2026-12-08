import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const projectRoot = resolve(__dirname, '..');
const distDir = join(projectRoot, 'dist');

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon' };

function backendInfo(env) {
  const raw = String(env.LUCID_BACKEND_URL || '').replace(/\/+$/, '');
  if (!raw) return { base: '', host: '', valid: false, reason: 'missing_backend_url' };
  try {
    const url = new URL(raw);
    const loopback = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return { base: '', host: '', valid: false, reason: 'requires_https_or_loopback_http' };
    if (url.username || url.password || url.search || url.hash) return { base: '', host: '', valid: false, reason: 'credentials_query_or_fragment_not_allowed' };
    return { base: raw, host: url.hostname, valid: true };
  } catch { return { base: '', host: '', valid: false, reason: 'invalid_url' }; }
}
function backendBase(env) { return backendInfo(env).base; }

export function proxyConfig(env = process.env) {
  const info = backendInfo(env);
  const token = String(env.LUCID_ACCESS_TOKEN || '');
  const service = String(env.AI_PROVIDER_NAME || '未配置');
  const model = String(env.AI_MODEL || '未配置');
  const configured = Boolean(info.valid && token.length >= 32);
  return {
    configured,
    service,
    model,
    backendAddress: info.host,
    reason: configured ? undefined : (!info.valid ? info.reason : 'missing_or_short_access_token'),
  };
}

const ALLOWED_ERRORS = new Set(['invalid_request', 'invalid_json', 'input_too_large', 'request_id_conflict', 'limit_reached', 'provider_unavailable', 'provider_timeout', 'not_configured', 'unauthorized', 'json_required', 'method_not_allowed', 'invalid_model_result', 'proxy_timeout']);
function safeStatusError(status) { if (status === 409) return 'request_id_conflict'; if (status === 429) return 'limit_reached'; if (status === 413) return 'input_too_large'; if (status === 503) return 'not_configured'; if (status === 504) return 'provider_timeout'; return 'upstream_error'; }

async function readBody(req, limit = 24000) {
  const chunks = []; let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) throw Object.assign(new Error('too_large'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(body);
}

async function serveStatic(req, res) {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://local').pathname); } catch { res.writeHead(400); res.end(); return; }
  if (pathname === '/' || !pathname) pathname = '/index.html';
  const file = normalize(join(distDir, pathname));
  const rel = relative(distDir, file);
  if (rel.startsWith('..') || isAbsolute(rel)) { res.writeHead(403); res.end(); return; }
  try {
    const info = await stat(file);
    if (!info.isFile()) throw new Error('not_file');
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream', 'cache-control': pathname === '/index.html' ? 'no-store' : 'public,max-age=3600' });
    res.end(body);
  } catch {
    // SPA fallback; do not expose filesystem paths.
    try { const body = await readFile(join(distDir, 'index.html')); res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-store' }); res.end(body); }
    catch { res.writeHead(404); res.end(); }
  }
}

export function createProxyServer(env = process.env) {
  return createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://local');
    if (url.pathname === '/health') return sendJson(res, 200, { status: 'ok', configured: proxyConfig(env).configured });
    if (url.pathname === '/api/lucid/config') return sendJson(res, 200, proxyConfig(env));
    if (url.pathname === '/api/lucid/decision-options') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
      const config = proxyConfig(env);
      if (!config.configured) return sendJson(res, 503, { error: 'not_configured' });
      let body;
      try { body = await readBody(req); } catch (error) { return sendJson(res, error.status || 400, { error: error.status === 413 ? 'input_too_large' : 'invalid_request' }); }
      let parsed;
      try { parsed = JSON.parse(body); } catch { return sendJson(res, 400, { error: 'invalid_json' }); }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).some(k => !['requestID', 'original'].includes(k))) return sendJson(res, 400, { error: 'invalid_request' });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30000);
      try {
        const upstream = await fetch(backendBase(env) + '/v1/decision-options', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + env.LUCID_ACCESS_TOKEN }, body: JSON.stringify(parsed), signal: controller.signal, redirect: 'error' });
        const text = await upstream.text();
        if (upstream.status >= 400) {
          let code = safeStatusError(upstream.status);
          try { const parsedError = JSON.parse(text); if (parsedError && typeof parsedError.error === 'string' && ALLOWED_ERRORS.has(parsedError.error)) code = parsedError.error; } catch { /* fixed fallback */ }
          return sendJson(res, upstream.status, { error: code });
        }
        res.writeHead(upstream.status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
        res.end(text);
      } catch { sendJson(res, 504, { error: 'proxy_timeout' }); }
      finally { clearTimeout(timer); }
      return;
    }
    if (url.pathname === '/api/lucid/clarifications') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
      const config = proxyConfig(env);
      if (!config.configured) return sendJson(res, 503, { error: 'not_configured' });
      let body;
      try { body = await readBody(req); } catch (error) { return sendJson(res, error.status || 400, { error: error.status === 413 ? 'input_too_large' : 'invalid_request' }); }
      let parsed;
      try { parsed = JSON.parse(body); } catch { return sendJson(res, 400, { error: 'invalid_json' }); }
      // The proxy owns the secret and forwards only the five public fields.
      const allowed = ['requestID', 'original', 'phase', 'question', 'reply'];
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).some(k => !allowed.includes(k))) return sendJson(res, 400, { error: 'invalid_request' });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30000);
      try {
        const upstream = await fetch(backendBase(env) + '/v1/clarifications', {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer ' + env.LUCID_ACCESS_TOKEN },
          body: JSON.stringify(parsed),
          signal: controller.signal,
          redirect: 'error',
        });
        const text = await upstream.text();
        if (upstream.status >= 400) {
          let code = safeStatusError(upstream.status);
          try { const parsedError = JSON.parse(text); if (parsedError && typeof parsedError.error === 'string' && ALLOWED_ERRORS.has(parsedError.error)) code = parsedError.error; } catch { /* fixed fallback */ }
          return sendJson(res, upstream.status, { error: code });
        }
        res.writeHead(upstream.status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
        res.end(text);
      } catch {
        sendJson(res, 504, { error: 'proxy_timeout' });
      } finally { clearTimeout(timer); }
      return;
    }
    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res);
    res.writeHead(405); res.end();
  });
}

async function loadEnvFile(file) {
  try {
    const { readFile } = await import('node:fs/promises');
    const text = await readFile(file, 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  } catch { /* optional */ }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await loadEnvFile(join(projectRoot, '.env.local'));
  const port = Number(process.env.PORT || 5180);
  const host = String(process.env.HOST || '127.0.0.1');
  createProxyServer(process.env).listen(port, host, () => {
    const cfg = proxyConfig(process.env);
    console.log(`LUCID React local: http://${host}:${port}/`);
    console.log(`cloud configured: ${cfg.configured}${cfg.configured ? ' @ ' + cfg.backendAddress : ' (manual mode)'}`);
  });
}
