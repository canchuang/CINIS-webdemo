import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCloudResponse, partsToFragments, CloudContractError } from './cloud-core.mjs';

const original = '老师说我的海报有两处影响阅读，我听完挺泄气，觉得整张都没救了。';
const reply = '只记得他说标题太小，另一处我没记住。';
const base = {
  requestID: 'req-12345678', provider: 'MockTest', model: 'mock-ui', result: {
    parts: [
      { kind: 'fact', quote: '海报有两处影响阅读', reason: '明确反馈', source: 'original' },
      { kind: 'fact', quote: '标题太小', reason: '补答中的反馈', source: 'reply' },
    ], known: '有两处影响阅读。', interpretation: '担心整张都没救了。', unknown: '另一处不知道。', question: '', summary: '只确认一处。', suggestedAction: '',
  },
};

test('validates echoed requestID, fields, enums, sources, quotes and followup question', () => {
  assert.equal(validateCloudResponse({ requestID: 'req-12345678', original, phase: 'followup', question: '哪两处？', reply }, base).result.question, '');
  const mismatch = structuredClone(base); mismatch.requestID = 'other';
  assert.throws(() => validateCloudResponse({ requestID: 'req-12345678', original, phase: 'initial', question: '', reply: '' }, mismatch), /request_id_mismatch/);
  const badKind = structuredClone(base); badKind.result.parts[0].kind = 'diagnosis';
  assert.throws(() => validateCloudResponse({ requestID: 'req-12345678', original, phase: 'initial', question: '', reply: '' }, badKind), /invalid_part/);
  const badQuote = structuredClone(base); badQuote.result.parts[0].quote = '不存在的句子';
  assert.throws(() => validateCloudResponse({ requestID: 'req-12345678', original, phase: 'initial', question: '', reply: '' }, badQuote), /quote_not_in_source/);
  const extraQuestion = structuredClone(base); extraQuestion.result.question = '再问一个？';
  assert.throws(() => validateCloudResponse({ requestID: 'req-12345678', original, phase: 'followup', question: '哪两处？', reply }, extraQuestion), /followup_question_not_empty/);
  const tooMany = structuredClone(base); tooMany.result.parts = Array.from({ length: 7 }, () => ({ kind: 'fact', quote: '标题太小', reason: 'x', source: 'reply' }));
  assert.throws(() => validateCloudResponse({ requestID: 'req-12345678', original, phase: 'initial', question: '', reply: '' }, tooMany), /invalid_result/);
});

test('maps original and reply quotes to independent offsets and preserves origin', () => {
  const frags = partsToFragments(original, reply, base.result.parts);
  assert.equal(frags.length, 2);
  assert.equal(frags[0].origin, 'original');
  assert.equal(frags[0].sourceStart, original.indexOf('海报有两处影响阅读'));
  assert.equal(frags[1].origin, 'reply');
  assert.equal(frags[1].sourceStart, reply.indexOf('标题太小'));
  assert.equal(original.slice(frags[0].sourceStart, frags[0].sourceEnd), '海报有两处影响阅读');
  assert.equal(reply.slice(frags[1].sourceStart, frags[1].sourceEnd), '标题太小');
  assert.equal(new Set(frags.map(f => f.id)).size, frags.length);
  assert.throws(() => partsToFragments(original, reply, [{ kind: 'fact', quote: '缺失', reason: 'x', source: 'reply' }]), /quote_not_in_source/);
});
