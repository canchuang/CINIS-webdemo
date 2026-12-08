import type { Fragment, TypeKey } from './model';
import { validateCloudResponse, partsToFragments as mapParts } from './cloud-core.mjs';

export interface CloudConfig {
  endpoint: string;
  decisionEndpoint: string;
  service: string;
  model: string;
  backendAddress: string;
  configured: boolean;
  reason?: string;
}

export interface DecisionOption {
  text: string;
  source: 'original' | 'ai';
  quote: string;
}

export interface DecisionEnvelope {
  requestID: string;
  provider: string;
  model: string;
  options: DecisionOption[];
}

export const emptyCloudConfig = (): CloudConfig => ({
  endpoint: '/api/lucid/clarifications',
  decisionEndpoint: '/api/lucid/decision-options',
  service: '未配置',
  model: '未配置',
  backendAddress: '',
  configured: false,
  reason: 'local_proxy_not_configured',
});

export interface CloudResult {
  requestID: string;
  provider: string;
  model: string;
  result: {
    parts: Array<{ kind: TypeKey; quote: string; reason: string; source: 'original' | 'reply' }>;
    known: string;
    interpretation: string;
    unknown: string;
    question: string;
    summary: string;
    suggestedAction: string;
  };
}

export const CLOUD_CONFIG_TIMEOUT_MS = 5000;

export interface CloudConfigProbe {
  ok: boolean;
  timedOut: boolean;
  config: CloudConfig;
}

/**
 * Read-only availability probe with a finite wait. Never throws: a timeout or
 * transport failure resolves as `ok: false` so callers can fall back safely and
 * never send user text on a failed probe.
 */
export async function probeCloudConfig(signal?: AbortSignal, timeoutMs = CLOUD_CONFIG_TIMEOUT_MS): Promise<CloudConfigProbe> {
  const controller = new AbortController();
  let timedOut = false;
  const forwardAbort = () => controller.abort();
  if (signal) { if (signal.aborted) controller.abort(); else signal.addEventListener('abort', forwardAbort); }
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, Math.max(250, timeoutMs));
  try {
    const res = await fetch('/api/lucid/config', { signal: controller.signal, headers: { accept: 'application/json' } });
    if (!res.ok) return { ok: false, timedOut: false, config: emptyCloudConfig() };
    const data = await res.json();
    return {
      ok: true,
      timedOut: false,
      config: {
        endpoint: '/api/lucid/clarifications',
        decisionEndpoint: '/api/lucid/decision-options',
        service: String(data.service || '未配置'),
        model: String(data.model || '未配置'),
        backendAddress: String(data.backendAddress || ''),
        configured: Boolean(data.configured),
        reason: data.reason ? String(data.reason) : undefined,
      },
    };
  } catch {
    return { ok: false, timedOut, config: emptyCloudConfig() };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
  }
}

export async function loadCloudConfig(signal?: AbortSignal): Promise<CloudConfig> {
  return (await probeCloudConfig(signal)).config;
}

export class CloudError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string) { super(code); this.status = status; this.code = code; }
}

export function partsToFragments(result: CloudResult, original: string, reply = ''): Fragment[] {
  return mapParts(original, reply, result.result.parts) as Fragment[];
}

export async function callDecisionOptions(original: string, config: CloudConfig, requestID: string, signal?: AbortSignal): Promise<DecisionEnvelope> {
  if (!config.configured) throw new CloudError(0, 'not_configured');
  const response = await fetch(config.decisionEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ requestID, original }),
    signal,
  });
  if (!response.ok) {
    let code = 'cloud_error';
    try { const body = await response.json(); code = String(body.error || code); } catch { /* no body */ }
    throw new CloudError(response.status, code);
  }
  const body = await response.json();
  if (!body || body.requestID !== requestID || !Array.isArray(body.options) || body.options.length < 2 || body.options.length > 3) throw new CloudError(502, 'invalid_result');
  const seen = new Set<string>();
  for (const item of body.options) {
    const text = typeof item?.text === 'string' ? item.text.trim() : '';
    const quote = typeof item?.quote === 'string' ? item.quote.trim() : '';
    if (!text || text.length > 120 || seen.has(text)) throw new CloudError(502, 'invalid_result');
    seen.add(text);
    if (item.source === 'original') { if (!quote || !original.includes(quote)) throw new CloudError(502, 'invalid_result'); }
    else if (item.source === 'ai') { if (quote !== '') throw new CloudError(502, 'invalid_result'); }
    else throw new CloudError(502, 'invalid_result');
  }
  return body as DecisionEnvelope;
}

export function syntheticDecisionOptions(original: string): DecisionOption[] {
  const text = original.trim();
  const pair = text.match(/要不要(.+?)(?:[，。！？?]|$)/) || text.match(/是不是要(.+?)(?:[，。！？?]|$)/);
  if (pair?.[1]) {
    const subject = pair[1].trim();
    return [
      { text: `去做：${subject}`, source: 'ai', quote: '' },
      { text: `先不做：${subject}`, source: 'ai', quote: '' },
    ];
  }
  return [
    { text: '先按现在的方向继续，边做边看', source: 'ai', quote: '' },
    { text: '先停一下，补一个关键信息再决定', source: 'ai', quote: '' },
  ];
}

export async function callCloud(input: {
  original: string;
  phase: 'initial' | 'followup';
  question: string;
  reply: string;
  requestID: string;
}, config: CloudConfig, signal?: AbortSignal): Promise<CloudResult> {
  if (!config.configured) throw new CloudError(0, 'not_configured');
  const response = await fetch(config.endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      requestID: input.requestID,
      original: input.original,
      phase: input.phase,
      question: input.phase === 'initial' ? '' : input.question,
      reply: input.phase === 'initial' ? '' : input.reply,
    }),
    signal,
  });
  if (!response.ok) {
    let code = 'cloud_error';
    try { const body = await response.json(); code = String(body.error || code); } catch { /* response body is intentionally not required */ }
    throw new CloudError(response.status, code);
  }
  const body = await response.json();
  try { validateCloudResponse(input, body); } catch (error: any) { throw new CloudError(502, error?.code || 'invalid_result'); }
  return body as CloudResult;
}
