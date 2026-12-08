import type { Fragment, TypeKey } from './model';
import { validateCloudResponse, partsToFragments as mapParts } from './cloud-core.mjs';

export interface CloudConfig {
  endpoint: string;
  service: string;
  model: string;
  backendAddress: string;
  configured: boolean;
  reason?: string;
}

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

export const emptyCloudConfig = (): CloudConfig => ({
  endpoint: '/api/lucid/clarifications',
  service: '未配置',
  model: '未配置',
  backendAddress: '',
  configured: false,
  reason: 'local_proxy_not_configured',
});

export async function loadCloudConfig(signal?: AbortSignal): Promise<CloudConfig> {
  try {
    const res = await fetch('/api/lucid/config', { signal, headers: { accept: 'application/json' } });
    if (!res.ok) return emptyCloudConfig();
    const data = await res.json();
    return {
      endpoint: '/api/lucid/clarifications',
      service: String(data.service || '未配置'),
      model: String(data.model || '未配置'),
      backendAddress: String(data.backendAddress || ''),
      configured: Boolean(data.configured),
      reason: data.reason ? String(data.reason) : undefined,
    };
  } catch {
    return emptyCloudConfig();
  }
}

export class CloudError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string) { super(code); this.status = status; this.code = code; }
}

export function partsToFragments(result: CloudResult, original: string, reply = ''): Fragment[] {
  return mapParts(original, reply, result.result.parts) as Fragment[];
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
