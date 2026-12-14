export type Screen = 'home' | 'input' | 'need' | 'classify' | 'clarify' | 'basis' | 'settle' | 'cloudReview' | 'decision' | 'summary' | 'review' | 'account' | 'plus';
export type TypeKey = 'fact' | 'feeling' | 'guess' | 'action';
export type SummaryKind = 'action' | 'late' | 'letgo';
export type Step = 'input' | 'classify' | 'clarify' | 'basis' | 'settle' | 'cloudReview' | 'summary';
export type SaveState = 'saved' | 'saving' | 'failed';
export type ActionStatus = 'none' | 'pending' | 'done' | 'cancelled';
export type BasisState = 'clear' | 'some' | 'unclear' | null;

export interface Fragment {
  id: string;
  text: string;
  type: TypeKey;
  sourceStart: number;
  sourceEnd: number;
  confirmed: boolean;
  explanation?: string;
  confirmation?: 'suggested' | 'confirmed' | 'uncertain';
  suggestedType?: TypeKey;
  source?: 'local' | 'cloud' | 'manual';
  origin?: 'original' | 'reply';
}

export interface ClarificationRound {
  id: string;
  question: string;
  answer: string;
  skipped: boolean;
  createdAt: number;
  phase?: 'initial' | 'followup';
  requestID?: string;
  answered?: boolean;
  initialQuestion?: string;
  originalRevision?: number;
  sourceOriginal?: string;
}

export interface Result {
  known: string;
  interpretation: string;
  unknown: string;
  feeling: string;
  summary?: string;
}

export interface DecisionRecord {
  options: { id?: string; text: string; source: 'original' | 'ai' | 'manual'; quote?: string }[];
  selected: string;
  selectedId?: string;
  sourceLabel: string;
}

export interface LucidRecord {
  id: string;
  createdAt: number;
  updatedAt: number;
  originalText: string;
  version: number;
  status: 'draft' | 'organizing' | 'settled';
  step: Step;
  saveStatus: SaveState;
  category: TypeKey | null;
  suggestedCategory: TypeKey | null;
  categoryConfirmed: boolean;
  fragments: Fragment[];
  rounds: ClarificationRound[];
  result: Result;
  resultVersion: number;
  /** True once the user saved their own edit; display filters never touch it. */
  resultEdited?: boolean;
  /** True when the classification changed after a result was stored. */
  resultStale?: boolean;
  /** Fields the user wrote by hand; kept through a stale re-derive. */
  resultManual?: Partial<Result>;
  /** Which source produced the last stored result ('cloud' = successful AI). */
  resultSource?: 'cloud' | 'local';
  /** A short note the user added later (补记) on a saved record. */
  note?: string;
  treatment: SummaryKind | null;
  actionText: string;
  actionStatus: ActionStatus;
  basis: BasisState;
  basisNote: string;
  basisByFragment: Record<string, BasisState>;
  cloudQuestion?: string;
  cloudRequestID?: string;
  cloudRoundID?: string;
  suggestedAction?: string;
  decision?: DecisionRecord;
}

export const STORAGE_KEY = 'lucid-records-v3';
export const LEGACY_KEY = 'lucid-draft';

export function uid(prefix = 'rec') {
  return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

export function emptyResult(): Result {
  return { known: '', interpretation: '', unknown: '', feeling: '', summary: '' };
}

export function createRecord(text = '', id = uid()): LucidRecord {
  const now = Date.now();
  return {
    id,
    createdAt: now,
    updatedAt: now,
    originalText: text,
    version: 1,
    status: 'draft',
    step: 'input',
    saveStatus: 'saved',
    category: null,
    suggestedCategory: null,
    categoryConfirmed: false,
    fragments: [],
    rounds: [],
    result: emptyResult(),
    resultVersion: 1,
    treatment: null,
    actionText: '',
    actionStatus: 'none',
    basis: null,
    basisNote: '',
    basisByFragment: {},
    cloudQuestion: '',
    cloudRequestID: '',
    cloudRoundID: '',
    suggestedAction: '',
    decision: undefined,
  };
}

export function loadRecords(): { records: LucidRecord[]; error: string | null } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return { records: parsed.map(normalizeRecord), error: null };
    }
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy) return { records: [createRecord(legacy)], error: null };
    return { records: [], error: null };
  } catch {
    return { records: [], error: '本地数据读取失败，已保留原有存储，请刷新后重试。' };
  }
}

export function writeRecords(records: LucidRecord[]): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
    return true;
  } catch {
    return false;
  }
}

export function normalizeRecord(raw: Partial<LucidRecord>): LucidRecord {
  const base = createRecord(raw.originalText || '', raw.id || uid());
  return {
    ...base,
    ...raw,
    version: raw.version || 1,
    saveStatus: raw.saveStatus === 'failed' ? 'failed' : 'saved',
    category: raw.category || null,
    categoryConfirmed: !!raw.categoryConfirmed,
    fragments: raw.fragments || [],
    rounds: raw.rounds || [],
    result: { ...emptyResult(), ...(raw.result || {}) },
    resultVersion: raw.resultVersion || 1,
    treatment: raw.treatment || null,
    actionText: raw.actionText || '',
    actionStatus: raw.actionStatus || 'none',
    basis: raw.basis || null,
    basisNote: raw.basisNote || '',
    basisByFragment: raw.basisByFragment || {},
    cloudQuestion: raw.cloudQuestion || '',
    cloudRequestID: raw.cloudRequestID || '',
    cloudRoundID: raw.cloudRoundID || '',
    suggestedAction: raw.suggestedAction || '',
    decision: raw.decision || undefined,
  };
}

export const typeMeta: Record<TypeKey, { label: string; sub: string; color: string; soft: string; darkColor: string; darkSoft: string }> = {
  fact: { label: '发生的事', sub: '可以观察或核对的信息', color: '#47718C', soft: '#E9F2F7', darkColor: '#9AC7E2', darkSoft: '#1E2B31' },
  feeling: { label: '我的感受', sub: '此刻的情绪和体验', color: '#A55E72', soft: '#F7EAF0', darkColor: '#E5A7B8', darkSoft: '#30232A' },
  guess: { label: '我的推测', sub: '对原因、动机或未来的解释', color: '#6F6591', soft: '#EEEAF5', darkColor: '#C8BDEA', darkSoft: '#292333' },
  action: { label: '我能做的', sub: '自己可以执行的行动', color: '#557D6A', soft: '#EAF2ED', darkColor: '#9FD0B8', darkSoft: '#1F2C26' },
};

export function getDrafts(records: LucidRecord[]) {
  return records.filter(r => r.status !== 'settled' && r.originalText.trim());
}

export function tagFor(record: LucidRecord) {
  if (record.status === 'settled') {
    if (record.actionStatus === 'done') return '行动已完成';
    if (record.actionStatus === 'cancelled') return '已取消';
    if (record.treatment === 'action') return '待行动';
    if (record.treatment === 'late') return '晚点再看';
    return '已放下';
  }
  if (record.status === 'organizing') return '整理中';
  return '草稿';
}

export function statusFilter(record: LucidRecord, filter: string) {
  if (filter === '全部') return true;
  if (filter === '待行动') return record.treatment === 'action' && record.actionStatus === 'pending';
  if (filter === '晚点再看') return record.treatment === 'late';
  if (filter === '已放下') return record.treatment === 'letgo';
  return true;
}

export function searchableText(record: LucidRecord) {
  const shown = getResult(record);
  return [
    record.originalText,
    record.rounds.map(r => r.answer).join(' '),
    shown.known,
    shown.interpretation,
    shown.unknown,
    shown.feeling,
    shown.summary || '',
    record.decision?.selected || '',
    record.decision?.options.map(o => o.text).join(' ') || '',
  ].join(' ');
}

export function getSnippet(record: LucidRecord, query: string) {
  const text = searchableText(record);
  if (!query) return record.originalText;
  const index = text.toLowerCase().indexOf(query.toLowerCase());
  if (index < 0) return text.slice(0, 80);
  const start = Math.max(0, index - 18);
  const end = Math.min(text.length, index + query.length + 60);
  return (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
}

export function makeFragments(text: string): Fragment[] {
  const parts: { text: string; start: number; end: number }[] = [];
  const re = /[^。！？!?；;\n]+[。！？!?；;]?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m[0].trim()) parts.push({ text: m[0].trim(), start: m.index, end: m.index + m[0].length });
  }
  return parts.map((p, index) => {
    const t = p.text;
    let type: TypeKey = 'fact';
    if (/觉得|肯定|应该|可能|猜|好像|认为|以为/.test(t)) type = 'guess';
    else if (/难过|不安|害怕|生气|委屈|焦虑|开心|失望|烦/.test(t)) type = 'feeling';
    else if (/可以|先|试试|做|告诉|问|通知|准备|安排|练习/.test(t)) type = 'action';
    return { id: 'f' + index, text: t, type, sourceStart: p.start, sourceEnd: p.end, confirmed: false };
  });
}

export function clarifyQuestion(record: LucidRecord): string {
  const text = record.originalText;
  if (/没天赋|不行|没用|不够好|失败|很差|做不到|不如别人/.test(text)) return '具体哪里没达到你的预期？';
  if (!/回复|消息|通知|说|做|发生|看到|听到|皱眉|面试|等待/.test(text)) return '发生了什么，让你这样想？';
  if (/觉得|肯定|应该|可能|猜|以为|估计/.test(text) && /他|她|对方|领导|HR|别人/.test(text)) return '除此之外，对方还说了什么吗？';
  if (/等|结果|通知|回复|消息|面试/.test(text)) return '对方有说什么时候给结果吗？';
  return '你主要根据什么这样理解？';
}

export function hasConcreteEvent(record: LucidRecord) {
  return /回复|消息|通知|说|做|发生|看到|听到|皱眉|面试|等待|两小时|一直/.test(record.originalText);
}

export function initialResult(record: LucidRecord): Result {
  return {
    known: record.category === 'fact' ? record.originalText : '',
    interpretation: record.category === 'guess' ? record.originalText : '',
    unknown: record.rounds.some(r => r.skipped) ? '目前还不确定。' : '',
    feeling: record.category === 'feeling' ? record.originalText : '',
  };
}

export function getResult(record: LucidRecord): Result {
  const fragments = record.fragments || [];
  const facts = fragments.filter(f => f.type === 'fact').map(f => f.text).join('；');
  const guesses = fragments.filter(f => f.type === 'guess').map(f => f.text).join('；');
  const feelings = fragments.filter(f => f.type === 'feeling').map(f => f.text).join('；');
  const uncertain = fragments.filter(f => f.confirmation === 'uncertain').map(f => f.text).join('；');
  const base: Result = fragments.length ? { known: facts, interpretation: guesses, unknown: uncertain ? `还需要确认：${uncertain}` : '', feeling: feelings } : initialResult(record);
  // An old clarification answer describes the classification as it was then; it
  // must not overwrite a correction the user has already made.
  if (!record.resultStale) {
    const last = [...record.rounds].reverse().find(r => r.answer.trim() || r.skipped);
    if (last) {
      if (last.skipped) base.unknown = base.unknown || '目前还不确定。';
      else if (record.category === 'fact') base.known = last.answer;
      else if (record.category === 'guess') base.interpretation = last.answer;
      else base.known = last.answer;
    }
  }
  const stored = record.result || emptyResult();
  const manual = record.resultManual || {};
  const manualKeys = Object.keys(manual) as (keyof Result)[];
  const edited = record.resultEdited === true || manualKeys.length > 0;
  // The classification changed after this result was written, so the stored
  // wording may now contradict the user's own correction. Show what the
  // fragments actually say, keep a meaningful unknown that does not derive
  // from a fragment type, and never keep a conclusion the user has denied.
  if (record.resultStale) {
    const out: Result = {
      known: base.known,
      interpretation: base.interpretation,
      unknown: stored.unknown || base.unknown,
      feeling: base.feeling,
      summary: '',
    };
    for (const k of manualKeys) (out as any)[k] = (manual as any)[k];
    return out;
  }
  // A user edit (even one that cleared every field) is authoritative: do not
  // fall back to the fragment-derived text just because all fields are empty.
  if (Object.values(stored).some(Boolean) || edited) return { ...base, ...stored, ...manual };
  return base;
}

export function isBlank(text: string) {
  return !text.replace(/\s/g, '').length;
}

// Was this record's last result successfully produced by the cloud AI?
// Uses the persisted source field first, then (for old records made before the
// field existed) falls back to a stored successful round. Old local-fallback
// request ids start with "local-" and are not cloud proof.
export function hasCloudResultSource(record: LucidRecord): boolean {
  if (record.resultSource === 'cloud') return true;
  if (record.resultSource === 'local') return false;
  return (record.rounds || []).some(r => typeof r.requestID === 'string' && r.requestID.trim() !== '' && !r.requestID.startsWith('local-'));
}

// True for a result that is not an AI cloud result (old local fallback or
// manual classification): those can be re-run through the same confirm-send
// flow. A record that already is a 做个选择 result has no such entry point.
export function isBasicResult(record: LucidRecord): boolean {
  return !record.decision && !hasCloudResultSource(record);
}
