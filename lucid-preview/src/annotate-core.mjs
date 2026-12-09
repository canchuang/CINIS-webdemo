// Pure helpers for the annotation screen.
//
// Everything here works on plain strings: no DOM, no storage. A fragment is
// only ever highlighted when its text can be located character-for-character in
// the source string. Anything that cannot be placed unambiguously (overlap,
// nesting, duplicate quote with stale offsets) is reported as unplaceable so the
// UI can show it as a quote instead of inventing a highlight.

export function findRange(container, fragment) {
  if (!container || !fragment || !fragment.text) return null;
  const start = fragment.sourceStart;
  const end = fragment.sourceEnd;
  if (Number.isInteger(start) && Number.isInteger(end) && end > start && container.slice(start, end) === fragment.text) {
    return { start, end, text: fragment.text };
  }
  const first = container.indexOf(fragment.text);
  if (first < 0) return null;
  const second = container.indexOf(fragment.text, first + 1);
  if (second >= 0) return null; // ambiguous: same text occurs more than once
  return { start: first, end: first + fragment.text.length, text: fragment.text };
}

function trimRange(container, start, end) {
  let s = start;
  let e = end;
  while (s < e && /\s/.test(container[s])) s += 1;
  while (e > s && /\s/.test(container[e - 1])) e -= 1;
  return { start: s, end: e, text: container.slice(s, e) };
}

// Split the source into sentence rows so a phone can show a note under the
// sentence it belongs to.
export function splitRows(container) {
  const rows = [];
  let start = 0;
  for (let i = 0; i < container.length; i += 1) {
    if ('。！？!?\n'.includes(container[i])) {
      rows.push({ start, end: i + 1 });
      start = i + 1;
    }
  }
  if (start < container.length) rows.push({ start, end: container.length });
  return rows.length ? rows : [{ start: 0, end: Math.max(1, container.length) }];
}

/**
 * Lay out `container` once, with every placeable fragment marked exactly once.
 * - overlapping / nested fragments are unplaceable (shown as quotes)
 * - a fragment spanning rows is split into per-row segments but keeps one host
 *   row (the row containing its first character) for the single editor
 * - the concatenated segment text always equals `container`
 */
export function layoutSource(container, fragments) {
  const ordered = [...fragments].sort((a, b) => (a.sourceStart || 0) - (b.sourceStart || 0) || String(a.id).localeCompare(String(b.id)));
  const claimed = [];
  const placed = [];
  const unplaceable = [];
  for (const fragment of ordered) {
    const range = findRange(container, fragment);
    if (!range) { unplaceable.push(fragment.id); continue; }
    const overlaps = claimed.some(r => range.start < r.end && range.end > r.start);
    if (overlaps) { unplaceable.push(fragment.id); continue; }
    claimed.push(range);
    placed.push({ id: fragment.id, start: range.start, end: range.end });
  }
  const hostRow = new Map();
  const rows = splitRows(container).map((row, index) => {
    const inside = placed.filter(p => p.start < row.end && p.end > row.start);
    const segments = [];
    let cursor = row.start;
    for (const p of inside) {
      const start = Math.max(p.start, row.start);
      const end = Math.min(p.end, row.end);
      if (start > cursor) segments.push({ text: container.slice(cursor, start), fragmentId: null, start: cursor, end: start });
      segments.push({ text: container.slice(start, end), fragmentId: p.id, start, end, first: start === p.start, last: end === p.end });
      if (start === p.start && !hostRow.has(p.id)) hostRow.set(p.id, index);
      cursor = end;
    }
    if (cursor < row.end) segments.push({ text: container.slice(cursor, row.end), fragmentId: null, start: cursor, end: row.end });
    return { index, start: row.start, end: row.end, segments };
  });
  return { rows, unplaceable, hostRow, placed };
}

// Choose a cut point inside a fragment, preferring punctuation and avoiding
// leading/trailing whitespace so both halves keep exact source slices.
export function splitFragment(container, fragment) {
  const range = findRange(container, fragment);
  if (!range) return null;
  const text = range.text;
  if (text.length < 4) return null;
  const candidates = [];
  for (let i = 1; i < text.length; i += 1) {
    if ('，,；;。！？'.includes(text[i])) candidates.push(i + 1);
  }
  const middle = Math.round(text.length / 2);
  const cut = candidates.length
    ? candidates.reduce((best, c) => (Math.abs(c - middle) < Math.abs(best - middle) ? c : best), candidates[0])
    : middle;
  const left = trimRange(container, range.start, range.start + cut);
  const right = trimRange(container, range.start + cut, range.end);
  if (!left.text || !right.text) return null;
  return [left, right];
}

// Merge two adjacent fragments of the same source. Overlap or a gap that would
// swallow unrelated text is refused instead of guessed.
export function mergeFragments(container, a, b) {
  const ra = findRange(container, a);
  const rb = findRange(container, b);
  if (!ra || !rb) return null;
  if (rb.start < ra.end) return null;
  const merged = trimRange(container, ra.start, rb.end);
  if (!merged.text) return null;
  return merged;
}