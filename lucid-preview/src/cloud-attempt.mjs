// Immutable stamps used to guard an in-flight cloud request against a record
// or draft that has changed since it was sent. They are not persisted.

export function attemptRecordStamp(rec) {
  return JSON.stringify([
    rec.id,
    rec.originalText,
    rec.version || 0,
    rec.cloudRequestID || '',
    rec.cloudRoundID || '',
    rec.cloudQuestion || '',
    rec.updatedAt || 0,
  ]);
}

export function cloudDraftStamp(d) {
  return String(d?.phase || '') + '\u0000' + String(d?.question || '') + '\u0000' + String(d?.reply || '');
}
