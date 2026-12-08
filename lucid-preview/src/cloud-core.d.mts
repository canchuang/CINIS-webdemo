export class CloudContractError extends Error { code: string; constructor(code?: string); }
export function validateCloudResponse(input: { original: string; phase: 'initial' | 'followup'; question: string; reply: string; requestID: string }, body: any): any;
export function partsToFragments(original: string, reply: string, parts: any[]): any[];
