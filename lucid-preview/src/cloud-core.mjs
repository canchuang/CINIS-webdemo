// Pure cloud response validation and fragment mapping.
// This file is intentionally dependency-free so it can be tested with node --test.
export class CloudContractError extends Error {
  constructor(code = 'invalid_result') { super(code); this.code = code; }
}

const KINDS = new Set(['fact', 'feeling', 'guess', 'action']);
const SOURCES = new Set(['original', 'reply']);

export function validateCloudResponse(input, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new CloudContractError('invalid_result');
  if (body.requestID !== input.requestID) throw new CloudContractError('request_id_mismatch');
  if (typeof body.provider !== 'string' || typeof body.model !== 'string') throw new CloudContractError('invalid_result');
  const result = body.result;
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw new CloudContractError('invalid_result');
  for (const key of ['known', 'interpretation', 'unknown', 'question', 'summary', 'suggestedAction']) {
    if (typeof result[key] !== 'string') throw new CloudContractError('invalid_result');
  }
  if (!Array.isArray(result.parts) || result.parts.length > 6) throw new CloudContractError('invalid_result');
  if (input.phase === 'followup' && result.question !== '') throw new CloudContractError('followup_question_not_empty');
  const seen = new Set();
  for (const part of result.parts) {
    if (!part || typeof part !== 'object' || Array.isArray(part)) throw new CloudContractError('invalid_result');
    if (!KINDS.has(part.kind) || !SOURCES.has(part.source)) throw new CloudContractError('invalid_part');
    if (typeof part.quote !== 'string' || !part.quote || typeof part.reason !== 'string' || !part.reason) throw new CloudContractError('invalid_part');
    const sourceText = part.source === 'reply' ? input.reply : input.original;
    if (!sourceText.includes(part.quote)) throw new CloudContractError('quote_not_in_source');
    const key = JSON.stringify([part.kind, part.source, part.quote]);
    if (seen.has(key)) throw new CloudContractError('duplicate_part');
    seen.add(key);
  }
  return body;
}

export function partsToFragments(original, reply, parts) {
  if (!Array.isArray(parts) || parts.length > 6) throw new CloudContractError('invalid_result');
  return parts.map((part, index) => {
    if (!part || !KINDS.has(part.kind) || !SOURCES.has(part.source)) throw new CloudContractError('invalid_part');
    const sourceText = part.source === 'reply' ? reply : original;
    const start = sourceText.indexOf(part.quote);
    if (start < 0) throw new CloudContractError('quote_not_in_source');
    return {
      id: 'cloud-' + index,
      text: part.quote,
      type: part.kind,
      sourceStart: start,
      sourceEnd: start + part.quote.length,
      origin: part.source,
      confirmed: false,
      confirmation: 'suggested',
      explanation: part.reason,
      suggestedType: part.kind,
      source: 'cloud',
    };
  });
}
