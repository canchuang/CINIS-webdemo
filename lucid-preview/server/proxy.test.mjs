import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createProxyServer, proxyConfig } from './proxy.mjs';

function listen(server) {
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

test('proxy config reports unconfigured without exposing secrets', () => {
  const cfg = proxyConfig({ LUCID_BACKEND_URL: '', LUCID_ACCESS_TOKEN: 'super-secret' });
  assert.equal(cfg.configured, false);
  assert.equal(JSON.stringify(cfg).includes('super-secret'), false);
});

test('proxy config rejects non-loopback http and short tokens', () => {
  const token = 't'.repeat(32);
  assert.equal(proxyConfig({ LUCID_BACKEND_URL: 'http://evil.example', LUCID_ACCESS_TOKEN: token }).configured, false);
  assert.equal(proxyConfig({ LUCID_BACKEND_URL: 'http://127.0.0.1:8787', LUCID_ACCESS_TOKEN: 'short' }).configured, false);
  assert.equal(proxyConfig({ LUCID_BACKEND_URL: 'http://127.0.0.1:8787', LUCID_ACCESS_TOKEN: token }).configured, true);
  assert.equal(proxyConfig({ LUCID_BACKEND_URL: 'https://model.example', LUCID_ACCESS_TOKEN: token }).configured, true);
});

test('proxy forwards only five fields to backend with server-owned bearer token', async () => {
  let seen = null;
  const backend = createServer((req, res) => {
    let body = ''; req.on('data', c => body += c); req.on('end', () => {
      seen = { url: req.url, auth: req.headers.authorization, body: JSON.parse(body) };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ requestID: seen.body.requestID, provider: 'Mock', model: 'mock', result: { parts: [{ kind: 'fact', quote: '面试后没有消息', reason: '原文事实', source: 'original' }], known: '未收到消息。', interpretation: '', unknown: '结果未知。', question: '', summary: '等待结果与结果未知要分开。', suggestedAction: '' } }));
    });
  });
  const backendPort = await listen(backend);
  const proxy = createProxyServer({ LUCID_BACKEND_URL: `http://127.0.0.1:${backendPort}`, LUCID_ACCESS_TOKEN: 'token-'.repeat(8), AI_PROVIDER_NAME: 'Mock', AI_MODEL: 'mock' });
  const port = await listen(proxy);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/lucid/clarifications`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ requestID: 'request-test-001', original: '面试后没有消息，我猜没有通过。', phase: 'initial', question: '', reply: '' }) });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.result.known, '未收到消息。');
    assert.equal(seen.url, '/v1/clarifications');
    assert.equal(seen.auth, 'Bearer ' + 'token-'.repeat(8));
    assert.deepEqual(Object.keys(seen.body), ['requestID', 'original', 'phase', 'question', 'reply']);
  } finally { proxy.close(); backend.close(); }
});

test('proxy refuses unavailable or non-configured backend without contacting one', async () => {
  const proxy = createProxyServer({ LUCID_BACKEND_URL: '', LUCID_ACCESS_TOKEN: '' });
  const port = await listen(proxy);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/lucid/clarifications`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { error: 'not_configured' });
  } finally { proxy.close(); }
});

test('proxy rejects extra fields before forwarding', async () => {
  const proxy = createProxyServer({ LUCID_BACKEND_URL: 'http://127.0.0.1:1', LUCID_ACCESS_TOKEN: 't'.repeat(32) });
  const port = await listen(proxy);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/lucid/clarifications`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ requestID: 'r', original: 'x', phase: 'initial', question: '', reply: '', modelURL: 'https://evil' }) });
    assert.equal(res.status, 400);
  } finally { proxy.close(); }
});

test('proxy forwards decision options with only requestID/original', async () => {
  let seen = null;
  const backend = createServer((req, res) => {
    let body = ''; req.on('data', c => body += c); req.on('end', () => {
      seen = { url: req.url, body: JSON.parse(body) };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ requestID: seen.body.requestID, provider: 'MockTest', model: 'mock-ui', options: [
        { text: '先继续当前方向', source: 'ai', quote: '' },
        { text: '先停下来补信息', source: 'ai', quote: '' },
      ] }));
    });
  });
  const backendPort = await listen(backend);
  const proxy = createProxyServer({ LUCID_BACKEND_URL: `http://127.0.0.1:${backendPort}`, LUCID_ACCESS_TOKEN: 't'.repeat(32) });
  const port = await listen(proxy);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/lucid/decision-options`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ requestID: 'decision-test-01', original: '要不要继续学画画？' }) });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.options.length, 2);
    assert.equal(seen.url, '/v1/decision-options');
    assert.deepEqual(Object.keys(seen.body), ['requestID', 'original']);
  } finally { proxy.close(); backend.close(); }
});

test('proxy preserves 409/429/504 statuses without exposing upstream body', async () => {
  for (const status of [409, 429, 504]) {
    const backend = createServer((req, res) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: status === 409 ? 'request_id_conflict' : status === 429 ? 'limit_reached' : 'provider_timeout', leak: 'should-not-leak' })); });
    const backendPort = await listen(backend);
    const proxy = createProxyServer({ LUCID_BACKEND_URL: `http://127.0.0.1:${backendPort}`, LUCID_ACCESS_TOKEN: 't'.repeat(32) });
    const port = await listen(proxy);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/lucid/clarifications`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ requestID: 'r', original: 'x', phase: 'initial', question: '', reply: '' }) });
      assert.equal(res.status, status);
      const text = await res.text();
      assert(!text.includes('should-not-leak'));
    } finally { proxy.close(); backend.close(); }
  }
});

test('static serving rejects path traversal outside dist', async () => {
  const proxy = createProxyServer({});
  const port = await listen(proxy);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/%2e%2e%2fpackage.json`);
    assert.notEqual(res.status, 200);
  } finally { proxy.close(); }
});
