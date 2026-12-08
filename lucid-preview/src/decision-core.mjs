export const MAX_ORIGINAL_UTF16 = 1200;
export function utf16Length(value) { return String(value || '').length; }
export function mergeDecisionOptions(existing, incoming) {
  const out = Array.isArray(existing) ? existing.slice() : [];
  for (const item of (Array.isArray(incoming) ? incoming : [])) {
    if (!item || !item.text || !item.text.trim()) continue;
    if (out.some(x => x.text.trim() === item.text.trim())) continue;
    out.push(item);
  }
  return out;
}
export function selectedDecisionText(options, selectedId) {
  const found = (Array.isArray(options) ? options : []).find(x => x.id === selectedId);
  return found && found.text ? found.text.trim() : '';
}
