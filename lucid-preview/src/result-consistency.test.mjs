import test from 'node:test';
import assert from 'node:assert/strict';
import { getResult, searchableText, createRecord } from './model.ts';

function baseRecord(overrides = {}) {
  const r = createRecord('他两小时没回复，我很不安，我猜他是不是嫌我烦。', 'rec-test');
  return {
    ...r,
    fragments: [
      { id: 'f1', text: '他两小时没回复', type: 'fact', source: 'cloud', confirmation: 'confirmed' },
      { id: 'f2', text: '我很不安', type: 'feeling', source: 'cloud', confirmation: 'confirmed' },
      { id: 'f3', text: '我猜他是不是嫌我烦', type: 'guess', source: 'cloud', confirmation: 'confirmed' },
    ],
    result: { known: '旧已知', interpretation: '我担心自己说错了话', unknown: '她是否读过消息', feeling: '有点难受', summary: '旧小结' },
    ...overrides,
  };
}

test('a fresh result is shown as stored', () => {
  const r = getResult(baseRecord());
  assert.equal(r.summary, '旧小结');
  assert.equal(r.interpretation, '我担心自己说错了话');
});

test('stale result falls back to fragments and drops the old summary', () => {
  const rec = baseRecord({ resultStale: true });
  const r = getResult(rec);
  assert.equal(r.summary, '');
  assert.equal(r.interpretation, '我猜他是不是嫌我烦');
  assert.equal(r.known, '他两小时没回复');
  assert.equal(r.feeling, '我很不安');
});

test('stale lookup cannot find the denied conclusion in search text', () => {
  const rec = baseRecord({ resultStale: true });
  const text = searchableText(rec);
  assert.ok(!text.includes('我担心自己说错了话'), 'old conclusion must not stay searchable');
  assert.ok(text.includes('我猜他是不是嫌我烦'));
});

test('an old clarification answer cannot override a corrected classification', () => {
  const rec = baseRecord({
    resultStale: true,
    category: 'guess',
    rounds: [{ id: 'r1', question: 'q', answer: '我答过的话', skipped: false, createdAt: 1 }],
  });
  const r = getResult(rec);
  assert.equal(r.interpretation, '我猜他是不是嫌我烦');
  assert.ok(!JSON.stringify(r).includes('我答过的话'));
});

test('hand-written fields survive a stale re-derive', () => {
  const rec = baseRecord({
    resultStale: true,
    resultManual: { summary: '我今晚先放下，明天再问一句。' },
  });
  assert.equal(getResult(rec).summary, '我今晚先放下，明天再问一句。');
});

test('stale keeps a meaningful stored unknown that does not conflict with the correction', () => {
  const rec = baseRecord({ resultStale: true });
  assert.equal(getResult(rec).unknown, '她是否读过消息');
});

test('a manual clear of unknown stays cleared in stale mode', () => {
  const rec = baseRecord({ resultStale: true, resultManual: { unknown: '' } });
  assert.equal(getResult(rec).unknown, '');
});

test('clearing every field by hand does not fall back to fragment text', () => {
  const rec = baseRecord({
    resultEdited: true,
    result: { known: '', interpretation: '', unknown: '', feeling: '', summary: '' },
    resultManual: { known: '', interpretation: '', unknown: '', feeling: '', summary: '' },
  });
  const r = getResult(rec);
  assert.equal(r.known, '');
  assert.equal(r.interpretation, '');
  assert.equal(r.unknown, '');
  assert.equal(r.feeling, '');
  assert.equal(r.summary, '');
});

test('a hand-written field overrides the model text, including an empty value', () => {
  const rec = baseRecord({ resultEdited: true, resultManual: { summary: '我自己的小结', feeling: '' } });
  const r = getResult(rec);
  assert.equal(r.summary, '我自己的小结');
  assert.equal(r.feeling, '');
});
