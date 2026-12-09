export function findRange(container: string, fragment: { text: string; sourceStart: number; sourceEnd: number }): { start: number; end: number; text: string } | null;
export function splitRows(container: string): { start: number; end: number }[];
export function layoutSource(container: string, fragments: Array<{ id: string; text: string; sourceStart: number; sourceEnd: number }>): {
  rows: { index: number; start: number; end: number; segments: { text: string; fragmentId: string | null; start: number; end: number; first?: boolean; last?: boolean }[] }[];
  unplaceable: string[];
  hostRow: Map<string, number>;
  placed: { id: string; start: number; end: number }[];
};
export function splitFragment(container: string, fragment: { text: string; sourceStart: number; sourceEnd: number }): { start: number; end: number; text: string }[] | null;
export function mergeFragments(container: string, a: { text: string; sourceStart: number; sourceEnd: number }, b: { text: string; sourceStart: number; sourceEnd: number }): { start: number; end: number; text: string } | null;