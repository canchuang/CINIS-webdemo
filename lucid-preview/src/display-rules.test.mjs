import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeField, isMetaCommentary, isSummaryOnlyFiller, shouldShowField, NEUTRAL_SUMMARY } from './display-rules.mjs';

test('normalizeField trims, unwraps quotes and is safe for null', () => {
  assert.equal(normalizeField(null), '');
  assert.equal(normalizeField('  “他还没回复。”  '), '他还没回复。');
  assert.equal(normalizeField('a\u00a0b'), 'a b');
});

test('empty and whitespace-only fields are hidden', () => {
  for (const value of ['', '   ', '\n\t', null, undefined]) {
    assert.equal(shouldShowField('known', value), false);
    assert.equal(shouldShowField('summary', value), false);
  }
});

test('pure meta commentary about the user or the material is hidden', () => {
  const samples = [
    '用户没有说明自己如何理解这件事。',
    '你还没有说明自己的感受。',
    '资料里还没有提及这件事。',
    '目前的信息还无法确定。',
    '以上内容由模型整理。',
    '先保留原样更稳妥',
    '目前还不确定。',
  ];
  for (const sample of samples) assert.equal(isMetaCommentary(sample), true, sample);
});

test('real content is kept, including meaningful uncertainty', () => {
  const kept = [
    '对方没回的原因还不清楚。',
    '他两小时没回复，双方没有约定回复时间。',
    '原因以及对此的感受都还不确定。',
    '用户发的消息已过去两小时，双方没有约定。',
    '我担心他嫌我烦。',
  ];
  for (const sample of kept) {
    assert.equal(isMetaCommentary(sample), false, sample);
    assert.equal(shouldShowField('unknown', sample), true, sample);
  }
});

test('a summary made only of filler is treated as absent', () => {
  const filler = [
    '资料里还没有提及，先保留原样更稳妥。',
    '目前确定的是，先保留原样更稳妥。',
    '目前来看，还需要再等等看。',
    '总的来说，简单来说。',
  ];
  for (const sample of filler) assert.equal(isSummaryOnlyFiller(sample), true, sample);
});

test('a summary with a real answer survives filler removal', () => {
  const kept = [
    '目前确定的是，他还没有回复，可以先约明天问一句。',
    '他还没回复，先做自己的事。',
    '双方没有约定回复时间，所以先不追问。',
  ];
  for (const sample of kept) {
    assert.equal(isSummaryOnlyFiller(sample), false, sample);
    assert.equal(shouldShowField('summary', sample), true, sample);
  }
});

test('meta commentary is hidden in every field, real text is kept', () => {
  assert.equal(shouldShowField('known', '先保留原样更稳妥'), false);
  assert.equal(shouldShowField('known', '他两小时没回复。'), true);
  assert.equal(shouldShowField('feeling', '我有点着急。'), true);
  assert.equal(shouldShowField('guess', '用户没有说明自己如何理解。'), false);
});

test('user-edited results are always shown exactly as written', () => {
  assert.equal(shouldShowField('summary', '资料里还没有提及，先保留原样更稳妥。', true), true);
  assert.equal(shouldShowField('unknown', '用户没有说明。', true), true);
});

test('the exact sentences accepted on the released summary build stay hidden', () => {
  const released = [
    '用户没有说明自己如何理解这件事。',
    '用户没有说明自己如何理解对方未回复的原因。',
    '目前用户尚未说明自己对这次未回复的理解，只是提供了一般回复节奏作参照。',
    '先保留原样更稳妥。',
    '目前确定的是，资料里还没有提及，先保留原样更稳妥。',
  ];
  for (const sample of released) assert.equal(shouldShowField('summary', sample), false, sample);
  // a real answer that merely starts the same way must survive
  assert.equal(shouldShowField('summary', '目前确定的是她还没回，明天再问一句。'), true);
});

test('the neutral line never claims a conclusion', () => {
  assert.equal(NEUTRAL_SUMMARY, '已保存，想继续时再回来。');
  assert.equal(isMetaCommentary(NEUTRAL_SUMMARY), false);
});

// Restored from the first parent (3443879) display-rules test cases.
test('empty fields absent; exact meta hidden only before editing', () => {
  assert.equal(shouldShowField('guess', '  '), false);
  assert.equal(shouldShowField('guess', '用户没有说明自己如何理解对方未回复的原因。'), false);
  assert.equal(shouldShowField('guess', '用户没有说明自己如何理解对方未回复的原因。', true), true);
});

test('meaningful uncertainty and mixed content remain intact', () => {
  assert.equal(shouldShowField('unknown', '还不知道对方为什么没回。'), true);
  assert.equal(shouldShowField('unknown', '资料里还没有提及对方的想法，但对方明确拒绝了。'), true);
});