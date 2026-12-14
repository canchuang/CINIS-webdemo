export function attemptRecordStamp(rec: { id: string; originalText: string; version?: number; cloudRequestID?: string; cloudRoundID?: string; cloudQuestion?: string; updatedAt?: number }): string;
export function cloudDraftStamp(d: { phase?: string; question?: string; reply?: string }): string;
