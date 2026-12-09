import test from 'node:test';
import assert from 'node:assert/strict';
import { findRange, splitRows, layoutSource, splitFragment, mergeFragments } from './annotate-core.mjs';

const f = (id, text, start, end) => ({ id, text, sourceStart: start, sourceEnd: end });

test('findRange accepts an exact slice and rejects stale offsets', () => {
  const text = '他两小时没回复，我很不安。';
  assert.deepEqual(findRange(text, f('a', '他两小时没回复', 0, 7)), { start: 0, end: 7, text: '他两小时没回复' });
  // wrong offsets, unique text -> indexOf fallback
  assert.deepEqual(findRange(text, f('a', '我很不安', 0, 4)), { start: 8, end: 12, text: '我很不安' });
  // text not present at all
  assert.equal(findRange(text, f('a', '不存在', 0, 3)), null);
});

test('duplicate quote without matching offsets is unplaceable', () => {
  const text = '我很不安，我很难过，我很不安。';
  assert.equal(findRange(text, f('a', '我很不安', 5, 9)), null);
});

test('layoutSource keeps the source text exactly once', () => {
  const text = '他两小时没回复，我很不安。我猜他是不是嫌我烦。';
  const fragments = [
    f('a', '他两小时没回复', 0, 6),
    f('b', '我很不安', 7, 11),
    f('c', '我猜他是不是嫌我烦', 12, 22),
  ];
  const { rows, unplaceable } = layoutSource(text, fragments);
  const joined = rows.map(r => r.segments.map(s => s.text).join('')).join('');
  assert.equal(joined, text);
  assert.deepEqual(unplaceable, []);
  const marks = rows.flatMap(r => r.segments.filter(s => s.fragmentId).map(s => s.fragmentId));
  assert.deepEqual(marks, ['a', 'b', 'c']);
});

test('overlapping and nested fragments degrade to quotes, text still once', () => {
  const text = '他两小时没回复，我很不安。';
  const fragments = [
    f('outer', '他两小时没回复', 0, 6),
    f('overlap', '小时没回复，我很', 1, 8),
    f('nested', '两小时', 1, 4),
  ];
  const { rows, unplaceable, placed } = layoutSource(text, fragments);
  assert.equal(rows.map(r => r.segments.map(s => s.text).join('')).join(''), text);
  assert.deepEqual(placed.map(p => p.id), ['outer']);
  assert.deepEqual(unplaceable.sort(), ['nested', 'overlap']);
});

test('a cross-sentence fragment renders in each row but has one host row', () => {
  const text = '他两小时没回复。我很不安。';
  const fragments = [f('span', '没回复。我很不安', 3, 13)];
  const { rows, hostRow } = layoutSource(text, fragments);
  const hits = rows.filter(r => r.segments.some(s => s.fragmentId === 'span'));
  assert.equal(hits.length, 2);
  assert.equal(hostRow.get('span'), hits[0].index);
  assert.equal(rows.map(r => r.segments.map(s => s.text).join('')).join(''), text);
});

test('splitFragment keeps exact slices, including spaces', () => {
  const text = '他  没 回复，我很 不安。';
  const fragment = f('a', text.slice(0, 7), 0, 7);
  const parts = splitFragment(text, fragment);
  assert.ok(parts);
  for (const part of parts) {
    assert.equal(text.slice(part.start, part.end), part.text, 'slice must equal text');
    assert.ok(part.text.length > 0);
  }
  assert.equal(parts[0].start, fragment.sourceStart);
  assert.equal(parts[1].end, fragment.sourceEnd);
  assert.ok(parts[0].end <= parts[1].start, 'halves must not overlap');
  // both halves remain locatable
  assert.ok(findRange(text, f('l', parts[0].text, parts[0].start, parts[0].end)));
  assert.ok(findRange(text, f('r', parts[1].text, parts[1].start, parts[1].end)));
});

test('mergeFragments refuses overlap and merges adjacent slices exactly', () => {
  const text = '他 两小时 没回复，我很不安。';
  const a = { text: '他 两小时', sourceStart: 0, sourceEnd: 5 };
  const b = { text: '没回复', sourceStart: 6, sourceEnd: 9 };
  const merged = mergeFragments(text, a, b);
  assert.ok(merged);
  assert.equal(text.slice(merged.start, merged.end), merged.text);
  assert.equal(merged.text, '他 两小时 没回复');

  const overlap = mergeFragments(text, a, { text: '两小时 没', sourceStart: 2, sourceEnd: 7 });
  assert.equal(overlap, null);
});

test('splitRows keeps sentence boundaries and never loses text', () => {
  const text = '第一句。第二句！第三句？尾巴';
  const rows = splitRows(text);
  assert.equal(rows.map(r => text.slice(r.start, r.end)).join(''), text);
  assert.equal(rows.length, 4);
});