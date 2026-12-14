import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { probeCloudConfig, callCloud, callDecisionOptions, CloudError } from './cloud.ts';

const realFetch = globalThis.fetch;

async function withFetch(impl, fn) {
  globalThis.fetch = impl;
  try { return await fn(); } finally { globalThis.fetch = realFetch; }
}

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
}

test('probeCloudConfig requires a strict boolean true: a string "true" is not configured', async () => {
  await withFetch(async () => jsonResponse({ configured: 'true', service: 'x', model: 'y' }), async () => {
    const p = await probeCloudConfig();
    assert.equal(p.ok, true);
    assert.equal(p.config.configured, false);
  });
  await withFetch(async () => jsonResponse({ configured: true, service: 'x', model: 'y' }), async () => {
    const p = await probeCloudConfig();
    assert.equal(p.config.configured, true);
  });
});

test('probeCloudConfig treats 404 / throw as not ok, timeout as timedOut', async () => {
  await withFetch(async () => new Response('nope', { status: 404 }), async () => {
    const p = await probeCloudConfig();
    assert.equal(p.ok, false);
    assert.equal(p.config.configured, false);
  });
  await withFetch(async () => { throw new TypeError('failed'); }, async () => {
    const p = await probeCloudConfig();
    assert.equal(p.ok, false);
    assert.equal(p.timedOut, false);
  });
  await withFetch((_url, init) => new Promise((_res, rej) => { init?.signal?.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError'))); }), async () => {
    const p = await probeCloudConfig(undefined, 30);
    assert.equal(p.ok, false);
    assert.equal(p.timedOut, true);
  });
});

test('callCloud sends exactly the five fields and maps 429 to a CloudError', async () => {
  const seen = [];
  await withFetch(async (url, init) => {
    seen.push({ url, init });
    return jsonResponse({ error: 'limit_reached' }, 429);
  }, async () => {
    const config = { endpoint: '/api/lucid/clarifications', decisionEndpoint: '/api/lucid/decision-options', service: 'x', model: 'y', backendAddress: '', configured: true };
    await assert.rejects(
      () => callCloud({ original: '他两小时没回复', phase: 'initial', question: '', reply: '', requestID: 'req-12345678' }, config),
      (e) => e instanceof CloudError && e.status === 429 && e.code === 'limit_reached',
    );
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, '/api/lucid/clarifications');
    assert.deepEqual(Object.keys(JSON.parse(seen[0].init.body)).sort(), ['original', 'phase', 'question', 'reply', 'requestID']);
  });
});

test('callDecisionOptions uses the same configured decision endpoint', async () => {
  const seen = [];
  await withFetch(async (url) => {
    seen.push(url);
    return jsonResponse({ requestID: 'req-12345678', provider: 'x', model: 'y', options: [
      { text: '先问一句', source: 'original', quote: '要不要去' },
      { text: '先等等看', source: 'ai', quote: '' },
    ] });
  }, async () => {
    const config = { endpoint: '/api/lucid/clarifications', decisionEndpoint: '/api/lucid/decision-options', service: 'x', model: 'y', backendAddress: '', configured: true };
    const env = await callDecisionOptions('要不要去', config, 'req-12345678');
    assert.equal(seen[0], '/api/lucid/decision-options');
    assert.equal(env.options.length, 2);
  });
});

test('source guard: startTogether always goes to the confirm sheet and never falls back to local rules', () => {
  const src = readFileSync(new URL('./App.tsx', import.meta.url), 'utf8');
  const start = src.indexOf('async function startTogether()');
  const end = src.indexOf('function startDecision()', start);
  assert.ok(start > 0 && end > start);
  const body = src.slice(start, end);
  assert.ok(src.includes('openCloudInitial()'));
  assert.equal(body.includes('localRuleProvider'), false);
  assert.equal(body.includes('基础整理'), false);
  const cloudSrc = readFileSync(new URL('./cloud.ts', import.meta.url), 'utf8');
  assert.ok(cloudSrc.includes('safe.configured === true'));
});

test('source guard: opening the cloud dialog holds pending ids in state only (no record commit)', () => {
  const src = readFileSync(new URL('./App.tsx', import.meta.url), 'utf8');
  const i = src.indexOf('function openCloudInitial()');
  const j = src.indexOf('function openCloudFollowup()', i);
  const k = src.indexOf('function skipCloudFollowup()', j);
  assert.ok(i > 0 && j > i && k > j);
  const initial = src.slice(i, j);
  const followup = src.slice(j, k);
  assert.equal(initial.includes('commit('), false, 'openCloudInitial must not commit');
  assert.equal(followup.includes('commit('), false, 'openCloudFollowup must not commit');
  assert.ok(initial.includes('setCloudRequestID(requestID)'));
  assert.ok(followup.includes('setCloudRequestID(requestID)'));
  const i2 = src.indexOf('function isCurrentAttempt(');
  const seg = src.slice(i2, i2 + 1400);
  assert.ok(seg.includes('attemptRecordStamp(rec) !== attempt.recordStamp'));
  assert.ok(seg.includes('cloudDraftStamp(cloudDraftRef.current) !== attempt.draftStamp'));
});
