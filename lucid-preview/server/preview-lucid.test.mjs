import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import { createPreviewApiMiddleware, PREVIEW_UPSTREAM } from './preview-lucid.mjs';

const HOST = '127.0.0.1';

function raw(port, { method = 'GET', path = '/', headers = {}, body = undefined } = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: HOST, port, path, method, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

async function startServer(options) {
  const middleware = createPreviewApiMiddleware(options);
  const server = createServer((req, res) => middleware(req, res, () => { res.statusCode = 404; res.end('not-api'); }));
  await new Promise(r => server.listen(0, HOST, r));
  return { server, port: server.address().port };
}

function jsonResponse(status, value) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
}

const CLARIFY = { requestID: 'req-12345678', original: '他两小时没回复，我很不安。', phase: 'initial', question: '', reply: '' };

test('config: GET forwards to the fixed netlify URL, no cookies/auth, no-store, only public fields', async () => {
  const calls = [];
  const { server, port } = await startServer({
    fetchImpl: async (url, init) => { calls.push({ url, init }); return jsonResponse(200, { configured: true, service: 'LUCID API', model: 'x', backendAddress: 'lucid-api-qnf9.onrender.com', release: '20261214' }); },
  });
  try {
    const res = await raw(port, { path: '/api/lucid/config', headers: { cookie: 'a=b', authorization: 'Bearer secret' } });
    assert.equal(res.status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, PREVIEW_UPSTREAM + '/api/lucid/config');
    assert.equal(calls[0].init.method, 'GET');
    assert.equal(calls[0].init.body, undefined);
    // The user's cookie / authorization never reach the relay.
    assert.equal(JSON.stringify(calls[0].init.headers).includes('secret'), false);
    assert.equal(JSON.stringify(calls[0].init.headers).toLowerCase().includes('cookie'), false);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    const body = JSON.parse(res.text);
    assert.equal(body.configured, true);
    assert.equal(body.backendAddress, undefined);
  } finally { server.close(); }
});

test('config: configured is strictly true (string "true" is not configured)', async () => {
  const { server, port } = await startServer({ fetchImpl: async () => jsonResponse(200, { configured: 'true' }) });
  try {
    const res = await raw(port, { path: '/api/lucid/config' });
    assert.equal(res.status, 200);
    assert.equal(JSON.parse(res.text).configured, false);
  } finally { server.close(); }
});

test('rejects query strings, unknown paths, wrong methods and cross-site POST', async () => {
  const calls = [];
  const { server, port } = await startServer({ fetchImpl: async (url) => { calls.push(url); return jsonResponse(200, { ok: true }); } });
  try {
    assert.equal((await raw(port, { path: '/api/lucid/config?x=1' })).status, 400);
    assert.equal((await raw(port, { path: '/api/lucid/nope' })).status, 404);
    assert.equal((await raw(port, { path: '/api/lucid/clarifications', method: 'GET' })).status, 405);
    queueMicrotask(() => {});
    const cross = await raw(port, { path: '/api/lucid/clarifications', method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://evil.example', 'sec-fetch-site': 'cross-site' }, body: JSON.stringify(CLARIFY) });
    assert.equal(cross.status, 403);
    const site = await raw(port, { path: '/api/lucid/clarifications', method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' }, body: JSON.stringify(CLARIFY) });
    assert.equal(site.status, 403);
    assert.equal(calls.length, 0);
  } finally { server.close(); }
});

test('rejects a non-loopback Host header', async () => {
  const { server, port } = await startServer({ fetchImpl: async () => jsonResponse(200, { ok: true }) });
  try {
    const res = await raw(port, { path: '/api/lucid/config', headers: { host: 'evil.example' } });
    assert.equal(res.status, 403);
  } finally { server.close(); }
});

test('POST clarifications: json only, size limited, fields validated, exactly five fields forwarded', async () => {
  const calls = [];
  const { server, port } = await startServer({ fetchImpl: async (url, init) => { calls.push({ url, init }); return jsonResponse(200, { ok: true }); } });
  try {
    // non-json content-type
    assert.equal((await raw(port, { path: '/api/lucid/clarifications', method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(CLARIFY) })).status, 415);
    // invalid json
    assert.equal((await raw(port, { path: '/api/lucid/clarifications', method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' })).status, 400);
    // extra field
    const extra = await raw(port, { path: '/api/lucid/clarifications', method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...CLARIFY, evil: 1 }) });
    assert.equal(extra.status, 400);
    // too large
    const big = await raw(port, { path: '/api/lucid/clarifications', method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...CLARIFY, original: 'x'.repeat(30000) }) });
    assert.equal(big.status, 413);
    // valid
    const ok = await raw(port, { path: '/api/lucid/clarifications', method: 'POST', headers: { 'content-type': 'application/json', origin: `http://${HOST}:${port}`, 'sec-fetch-site': 'same-origin' }, body: JSON.stringify(CLARIFY) });
    assert.equal(ok.status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, PREVIEW_UPSTREAM + '/api/lucid/clarifications');
    assert.equal(calls[0].init.method, 'POST');
    assert.deepEqual(Object.keys(JSON.parse(calls[0].init.body)).sort(), ['original', 'phase', 'question', 'reply', 'requestID']);
  } finally { server.close(); }
});

test('decision-options forwards only requestID/original', async () => {
  const calls = [];
  const { server, port } = await startServer({ fetchImpl: async (url, init) => { calls.push({ url, init }); return jsonResponse(200, { requestID: 'req-12345678', options: [] }); } });
  try {
    const res = await raw(port, { path: '/api/lucid/decision-options', method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ requestID: 'req-12345678', original: '要不要去' }) });
    assert.equal(res.status, 200);
    assert.equal(calls[0].url, PREVIEW_UPSTREAM + '/api/lucid/decision-options');
  } finally { server.close(); }
});

test('upstream 429 is preserved with a safe JSON error; unknown error text is not leaked', async () => {
  const { server, port } = await startServer({ fetchImpl: async () => jsonResponse(429, { error: 'limit_reached', detail: 'secret upstream detail' }) });
  try {
    const res = await raw(port, { path: '/api/lucid/clarifications', method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(CLARIFY) });
    assert.equal(res.status, 429);
    assert.deepEqual(JSON.parse(res.text), { error: 'limit_reached' });
    assert.equal(res.text.includes('secret'), false);
  } finally { server.close(); }
});

test('upstream timeout -> 504 proxy_timeout, exactly one upstream attempt (no retry)', async () => {
  let calls = 0;
  const { server, port } = await startServer({
    timeoutMs: 60,
    fetchImpl: (_url, init) => { calls += 1; return new Promise((_res, rej) => { init.signal.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError'))); }); },
  });
  try {
    const res = await raw(port, { path: '/api/lucid/prepare' });
    assert.equal(res.status, 504);
    assert.deepEqual(JSON.parse(res.text), { error: 'proxy_timeout' });
    assert.equal(calls, 1);
  } finally { server.close(); }
});

test('network error -> 502 safe error, no exception text; no retry', async () => {
  let calls = 0;
  const { server, port } = await startServer({ fetchImpl: async () => { calls += 1; throw new Error('ECONNRESET somewhere-secret'); } });
  try {
    const res = await raw(port, { path: '/api/lucid/config' });
    assert.equal(res.status, 502);
    assert.equal(res.text.includes('secret'), false);
    assert.equal(calls, 1);
  } finally { server.close(); }
});

test('GET /api/lucid/prepare is allowed and passed through', async () => {
  const calls = [];
  const { server, port } = await startServer({ fetchImpl: async (url) => { calls.push(url); return jsonResponse(200, { ok: true }); } });
  try {
    const res = await raw(port, { path: '/api/lucid/prepare' });
    assert.equal(res.status, 200);
    assert.equal(calls[0], PREVIEW_UPSTREAM + '/api/lucid/prepare');
  } finally { server.close(); }
});

test('the log callback never receives the user text', async () => {
  const logs = [];
  const { server, port } = await startServer({
    log: (...args) => logs.push(args.join(' ')),
    fetchImpl: async () => jsonResponse(200, { ok: true }),
  });
  try {
    await raw(port, { path: '/api/lucid/clarifications', method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(CLARIFY) });
    assert.equal(logs.join(' ').includes('没回复'), false);
  } finally { server.close(); }
});
