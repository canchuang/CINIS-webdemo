export const MAX_ORIGINAL_UTF16: number;
export function utf16Length(value: string): number;
export function mergeDecisionOptions<T extends { text: string }>(existing: T[], incoming: T[]): T[];
export function selectedDecisionText(options: { id?: string; text: string }[], selectedId: string): string;
