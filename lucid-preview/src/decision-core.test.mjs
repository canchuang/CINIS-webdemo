import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_ORIGINAL_UTF16, utf16Length, mergeDecisionOptions, selectedDecisionText } from './decision-core.mjs';

test('decision length uses the shared 1200 UTF-16 contract and handles emoji', () => {
  assert.equal(MAX_ORIGINAL_UTF16, 1200);
  assert.equal(utf16Length('😀'.repeat(600)), 1200);
  assert.equal(utf16Length('😀'.repeat(600) + 'a'), 1201);
  assert.equal(utf16Length('测'.repeat(1200)), 1200);
});

test('mergeDecisionOptions preserves manual options and de-duplicates incoming candidates', () => {
  const existing = [
    { id: 'manual-1', text: '我手填的', source: 'manual' },
    { id: 'manual-2', text: '重复候选', source: 'manual' },
  ];
  const incoming = [
    { id: 'ai-1', text: '重复候选', source: 'ai' },
    { id: 'ai-2', text: 'AI 候选', source: 'ai' },
    { id: 'ai-3', text: '  ', source: 'ai' },
  ];
  const merged = mergeDecisionOptions(existing, incoming);
  assert.deepEqual(merged.map(x => x.id), ['manual-1', 'manual-2', 'ai-2']);
});

test('selectedDecisionText uses the current text for the stable selected id', () => {
  const options = [
    { id: 'a', text: '旧文本' },
    { id: 'b', text: '另一个' },
  ];
  options[0].text = '改写后的文本';
  assert.equal(selectedDecisionText(options, 'a'), '改写后的文本');
  assert.equal(selectedDecisionText(options, 'missing'), '');
  assert.equal(selectedDecisionText(options, 'b'), '另一个');
});
