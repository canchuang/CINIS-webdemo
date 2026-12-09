import test from 'node:test';
import assert from 'node:assert/strict';

process.env.LUCID_PROXY_ENABLED = 'true';
process.env.LUCID_BACKEND_URL = 'https://lucid-api-qnf9.onrender.com';
process.env.LUCID_ACCESS_TOKEN = 't'.repeat(40);
process.env.LUCID_ALLOWED_HOSTS = 'portfolio-redesign--yanxihe-desgin.netlify.app';
process.env.LUCID_PREPARE_TIMEOUT_MS = '500';

const { default: handler, config } = await import('./lucid-proxy.mjs');

const HOST = 'https://portfolio-redesign--yanxihe-desgin.netlify.app';
const UPSTREAM = 'https://lucid-api-qnf9.onrender.com';
const ORIGINAL_TEXT = '同事今天还没回复，我有点着急，猜他没看到';
const CLARIFY_BODY = { requestID: 'req-12345678', original: ORIGINAL_TEXT, phase: 'initial', question: '', reply: '' };

function captureLogs() {
  const lines = [];
  const original = console.log;
  console.log = (...args) => { lines.push(args.map(String).join(' ')); };
  return { lines, restore: () => { console.log = original; } };
}

async function withFetch(impl, fn) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); return impl(String(url), init); };
  try { return await fn(calls); } finally { globalThis.fetch = original; }
}

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
}

function hangUntilAborted(init) {
  return new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  });
}

test('prepare hits the fixed health URL with GET, no credentials and discards the body', async () => {
  const logs = captureLogs();
  try {
    await withFetch(
      () => new Response('{"status":"ok","internal":"x"}', { status: 200 }),
      async (calls) => {
        const res = await handler(new Request(`${HOST}/api/lucid/prepare?url=https://evil.example`, { method: 'GET' }));
        assert.equal(res.status, 200);
        assert.deepEqual(await res.json(), { ok: true });
        assert.equal(calls.length, 1);
        assert.equal(calls[0].url, `${UPSTREAM}/health`);
        assert.equal(calls[0].init.method, 'GET');
        assert.equal(calls[0].init.headers, undefined);
        assert.equal(calls[0].init.body, undefined);
      },
    );
    const stages = logs.lines.map(l => JSON.parse(l));
    const headers = stages.find(s => s.stage === 'prepare_headers');
    const body = stages.find(s => s.stage === 'prepare_body');
    const total = stages.find(s => s.stage === 'prepare_total');
    assert.equal(headers.cum, false);
    assert.equal(body.cum, false);
    assert.equal(total.cum, true);
    assert.equal(typeof body.ms, 'number');
  } finally { logs.restore(); }
});

test('prepare rejects non-GET and foreign hosts without contacting upstream', async () => {
  await withFetch(
    () => { throw new Error('must not be called'); },
    async (calls) => {
      assert.equal((await handler(new Request(`${HOST}/api/lucid/prepare`, { method: 'POST', body: '{}' }))).status, 405);
      assert.equal((await handler(new Request('https://evil.example/api/lucid/prepare', { method: 'GET' }))).status, 403);
      assert.equal(calls.length, 0);
    },
  );
});

test('prepare is skipped when the proxy is not configured', async () => {
  process.env.LUCID_PROXY_ENABLED = 'false';
  try {
    await withFetch(
      () => { throw new Error('must not be called'); },
      async (calls) => {
        assert.equal((await handler(new Request(`${HOST}/api/lucid/prepare`, { method: 'GET' }))).status, 503);
        assert.equal(calls.length, 0);
      },
    );
  } finally { process.env.LUCID_PROXY_ENABLED = 'true'; }
});

test('prepare maps upstream 5xx to 502 and a hanging upstream to 504', async () => {
  await withFetch(
    () => new Response('nope', { status: 500 }),
    async () => {
      const res = await handler(new Request(`${HOST}/api/lucid/prepare`, { method: 'GET' }));
      assert.equal(res.status, 502);
      assert.deepEqual(await res.json(), { error: 'prepare_failed' });
    },
  );
  await withFetch(
    (_url, init) => hangUntilAborted(init),
    async () => {
      const started = Date.now();
      const res = await handler(new Request(`${HOST}/api/lucid/prepare`, { method: 'GET' }));
      assert.equal(res.status, 504);
      assert.deepEqual(await res.json(), { error: 'prepare_timeout' });
      assert.ok(Date.now() - started < 3000);
    },
  );
});

test('prepare body read failure is a failure, never a 200', async () => {
  const logs = captureLogs();
  try {
    await withFetch(
      () => {
        const response = new Response('{"status":"ok"}', { status: 200 });
        return { ok: true, status: 200, arrayBuffer: async () => { throw new DOMException('Body stream aborted', 'AbortError'); } };
      },
      async () => {
        const res = await handler(new Request(`${HOST}/api/lucid/prepare`, { method: 'GET' }));
        assert.equal(res.status, 502);
        assert.deepEqual(await res.json(), { error: 'prepare_failed' });
      },
    );
    const stages = logs.lines.map(l => JSON.parse(l));
    assert.equal(stages.find(s => s.stage === 'prepare_body').status, 'read_error');
    assert.equal(stages.find(s => s.stage === 'prepare_total').status, 502);
  } finally { logs.restore(); }
});

test('prepare treats a network error as 502 and an abort as 504', async () => {
  await withFetch(
    () => { throw new TypeError('network down'); },
    async () => {
      const res = await handler(new Request(`${HOST}/api/lucid/prepare`, { method: 'GET' }));
      assert.equal(res.status, 502);
      assert.deepEqual(await res.json(), { error: 'prepare_failed' });
    },
  );
});

test('an invalid prepare timeout env value falls back instead of aborting immediately', async () => {
  process.env.LUCID_PREPARE_TIMEOUT_MS = 'not-a-number';
  try {
    await withFetch(
      () => new Promise(resolve => setTimeout(() => resolve(jsonResponse({ status: 'ok' })), 150)),
      async () => {
        const res = await handler(new Request(`${HOST}/api/lucid/prepare`, { method: 'GET' }));
        assert.equal(res.status, 200, 'a NaN timeout must not become setTimeout(0)');
        assert.deepEqual(await res.json(), { ok: true });
      },
    );
  } finally { process.env.LUCID_PREPARE_TIMEOUT_MS = '500'; }
});

test('logger failures never change the response', async () => {
  const original = console.log;
  console.log = () => { throw new Error('logger exploded'); };
  try {
    await withFetch(
      () => jsonResponse({ requestID: CLARIFY_BODY.requestID, provider: 'x', model: 'y', result: {} }),
      async () => {
        const res = await handler(new Request(`${HOST}/api/lucid/clarifications`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(CLARIFY_BODY),
        }));
        assert.equal(res.status, 200);
      },
    );
    await withFetch(
      () => jsonResponse({ status: 'ok' }),
      async () => {
        assert.equal((await handler(new Request(`${HOST}/api/lucid/prepare`, { method: 'GET' }))).status, 200);
      },
    );
  } finally { console.log = original; }
});

test('clarifications still forwards exactly five fields with the server token', async () => {
  await withFetch(
    () => jsonResponse({ requestID: CLARIFY_BODY.requestID, provider: 'x', model: 'y', result: {} }),
    async (calls) => {
      const res = await handler(new Request(`${HOST}/api/lucid/clarifications`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(CLARIFY_BODY),
      }));
      assert.equal(res.status, 200);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, `${UPSTREAM}/v1/clarifications`);
      assert.equal(calls[0].init.headers.authorization, 'Bearer ' + process.env.LUCID_ACCESS_TOKEN);
      assert.deepEqual(Object.keys(JSON.parse(calls[0].init.body)), ['requestID', 'original', 'phase', 'question', 'reply']);
    },
  );
});

test('invalid bodies are rejected before any upstream call', async () => {
  await withFetch(
    () => { throw new Error('must not be called'); },
    async (calls) => {
      const res = await handler(new Request(`${HOST}/api/lucid/clarifications`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ requestID: 'req-12345678', original: ORIGINAL_TEXT }),
      }));
      assert.equal(res.status, 400);
      assert.equal(calls.length, 0);
    },
  );
});

test('an unreadable POST body is a controlled 502 with a total log, not an unhandled rejection', async () => {
  const logs = captureLogs();
  try {
    const fake = { url: `${HOST}/api/lucid/clarifications`, method: 'POST', text: async () => { throw new Error('socket closed'); } };
    const res = await handler(fake);
    assert.equal(res.status, 502);
    assert.deepEqual(await res.json(), { error: 'request_unreadable' });
    const stages = logs.lines.map(l => JSON.parse(l));
    assert.equal(stages.find(s => s.stage === 'receive').status, 'read_error');
    assert.equal(stages.find(s => s.stage === 'total').status, 502);
  } finally { logs.restore(); }
});

test('stage logs contain only the safe fields, mark cumulative correctly and never the user text', async () => {
  const logs = captureLogs();
  try {
    await withFetch(
      () => jsonResponse({ requestID: CLARIFY_BODY.requestID, provider: 'x', model: 'y', result: {} }),
      async () => {
        await handler(new Request(`${HOST}/api/lucid/clarifications`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(CLARIFY_BODY),
        }));
      },
    );
    assert.ok(logs.lines.length > 0);
    const allowed = new Set(['evt', 'id', 'stage', 'ms', 'status', 'cum']);
    const parsed = logs.lines.map(line => {
      assert.ok(!line.includes(ORIGINAL_TEXT), 'log must not contain user text');
      assert.ok(!line.includes('Bearer'));
      const obj = JSON.parse(line);
      for (const key of Object.keys(obj)) assert.ok(allowed.has(key), 'unexpected log field: ' + key);
      assert.equal(obj.evt, 'lucid_proxy_stage');
      assert.match(obj.id, /^[0-9a-f]{8,18}$/);
      assert.equal(typeof obj.ms, 'number');
      return obj;
    });
    const byStage = Object.fromEntries(parsed.map(p => [p.stage, p]));
    for (const stage of ['receive', 'validate', 'upstream_headers', 'upstream_body', 'total']) assert.ok(byStage[stage], 'missing stage ' + stage);
    assert.equal(byStage.receive.cum, true);
    assert.equal(byStage.validate.cum, true);
    assert.equal(byStage.upstream_headers.cum, false);
    assert.equal(byStage.upstream_body.cum, false);
    assert.equal(byStage.total.cum, true);
    assert.ok(byStage.upstream_body.ms >= 0);
    assert.ok(byStage.upstream_body.ms <= byStage.total.ms + 5);
    assert.equal(new Set(parsed.map(p => p.id)).size, 1, 'one opaque id per request');
  } finally { logs.restore(); }
});

test('rate limit covers the prepare route in the same budget as config and both POSTs', () => {
  assert.deepEqual(config.path, ['/api/lucid/config', '/api/lucid/prepare', '/api/lucid/clarifications', '/api/lucid/decision-options']);
  assert.deepEqual(config.rateLimit, { windowLimit: 6, windowSize: 60, aggregateBy: ['ip', 'domain'] });
});
