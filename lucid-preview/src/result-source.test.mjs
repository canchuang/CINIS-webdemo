import test from 'node:test';
import assert from 'node:assert/strict';
import { createRecord, hasCloudResultSource, isBasicResult } from './model.ts';

function rec(over = {}) { return { ...createRecord('他两小时没回复，我很不安。', 'rec-1'), ...over }; }

test('legacy local-fallback record (requestID local-…) is not cloud, so it is basic', () => {
  const r = rec({ rounds: [{ id: 'r1', question: '', answer: '', skipped: false, createdAt: 1, requestID: 'local-1790000000000' }], fragments: [{ id: 'f1', text: 'x', type: 'fact', source: 'local' }] });
  assert.equal(hasCloudResultSource(r), false);
  assert.equal(isBasicResult(r), true);
});

test('legacy cloud record (successful round with a real requestID) is cloud', () => {
  const r = rec({ rounds: [{ id: 'r1', question: '', answer: '', skipped: false, createdAt: 1, requestID: 'req-abc-123' }] });
  assert.equal(hasCloudResultSource(r), true);
  assert.equal(isBasicResult(r), false);
});

test('a persisted cloud resultSource stays cloud even when fragments were edited to manual or are empty (parts=[])', () => {
  const edited = rec({ resultSource: 'cloud', fragments: [{ id: 'f1', text: 'x', type: 'fact', source: 'manual' }] });
  assert.equal(hasCloudResultSource(edited), true);
  assert.equal(isBasicResult(edited), false);
  const partsEmpty = rec({ resultSource: 'cloud', fragments: [] });
  assert.equal(hasCloudResultSource(partsEmpty), true);
  assert.equal(isBasicResult(partsEmpty), false);
});

test('resultSource local is not cloud even if a round exists', () => {
  const r = rec({ resultSource: 'local', rounds: [{ id: 'r1', question: '', answer: '', skipped: false, createdAt: 1, requestID: 'req-abc-123' }] });
  assert.equal(hasCloudResultSource(r), false);
  assert.equal(isBasicResult(r), true);
});

test('manual record (no rounds, no source) can be re-organised; a decision record cannot', () => {
  const manual = rec();
  assert.equal(hasCloudResultSource(manual), false);
  assert.equal(isBasicResult(manual), true);
  const decided = rec({ decision: { options: [], selected: '先问一句', sourceLabel: '建议候选' } });
  assert.equal(isBasicResult(decided), false);
});

test('an old cloud record with rounds untouched after a manual text edit is still cloud', () => {
  const r = rec({ resultEdited: true, resultManual: { summary: '我的手写小结' }, rounds: [{ id: 'r1', question: '', answer: '', skipped: false, createdAt: 1, requestID: 'req-abc-123' }] });
  assert.equal(hasCloudResultSource(r), true);
});
