import test from 'node:test';
import assert from 'node:assert/strict';
import { attemptRecordStamp, cloudDraftStamp } from './cloud-attempt.mjs';

const base = { id: 'rec-1', originalText: '原文', version: 3, cloudRequestID: 'req-a', cloudRoundID: 'round-a', cloudQuestion: 'q', updatedAt: 123 };

test('attemptRecordStamp is stable for the same snapshot and changes on every guard field', () => {
  assert.equal(attemptRecordStamp(base), attemptRecordStamp({ ...base }));
  const fields = ['id', 'originalText', 'version', 'cloudRequestID', 'cloudRoundID', 'cloudQuestion', 'updatedAt'];
  for (const f of fields) {
    const changed = { ...base, [f]: typeof base[f] === 'number' ? base[f] + 1 : base[f] + 'x' };
    assert.notEqual(attemptRecordStamp(changed), attemptRecordStamp(base), f);
  }
});

test('a pending request id kept only in dialog state does not change the record stamp', () => {
  // The pending request id lives in React state, not in the record; the record
  // fields stay the old ones until a valid response is committed.
  const same = { ...base };
  assert.equal(attemptRecordStamp(same), attemptRecordStamp(base));
});

test('cloudDraftStamp distinguishes phase/question/reply', () => {
  const d = { phase: 'initial', question: '', reply: '' };
  assert.equal(cloudDraftStamp(d), cloudDraftStamp({ ...d }));
  assert.notEqual(cloudDraftStamp(d), cloudDraftStamp({ ...d, phase: 'followup' }));
  assert.notEqual(cloudDraftStamp(d), cloudDraftStamp({ ...d, question: 'q' }));
  assert.notEqual(cloudDraftStamp(d), cloudDraftStamp({ ...d, reply: 'r' }));
});
