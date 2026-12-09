import { shouldShowField } from './display-rules.mjs';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  createRecord, loadRecords, writeRecords, uid, getDrafts, tagFor, statusFilter, searchableText, getSnippet,
  makeFragments, clarifyQuestion, hasConcreteEvent, getResult, isBlank, emptyResult,
  type LucidRecord, type Screen, type TypeKey, type SummaryKind, type Step, type SaveState, type Fragment, type ClarificationRound,
} from './model';
import { localRuleProvider, mismatchWarning, explainFor } from './classification';
import { probeCloudConfig, callCloud, callDecisionOptions, partsToFragments, emptyCloudConfig, primeService, CloudError, type CloudConfig, type CloudResult } from './cloud';
import { MAX_ORIGINAL_UTF16, utf16Length, mergeDecisionOptions, selectedDecisionText } from './decision-core.mjs';
import { STATUS_ICONS } from './status-icons';

type ThemeMode = 'system' | 'light' | 'dark';
type VoiceState = 'recording' | 'transcribing' | 'complete' | 'permission' | 'error' | 'unsupported';
type IconName = 'pen' | 'mic' | 'back' | 'more' | 'dot' | 'clock' | 'user' | 'search' | 'x' | 'check' | 'right' | 'down' | 'spark' | 'heart' | 'eye' | 'leaf' | 'plus' | 'sun' | 'moon' | 'monitor' | 'rotate' | 'ban' | 'play' | 'file' | 'history' | 'list' | 'cloud' | 'help' | 'figure';
type DecisionChoice = { id: string; text: string; source: 'original' | 'ai' | 'manual'; quote?: string };

const typeMeta: Record<TypeKey, { label: string; sub: string; color: string; soft: string; icon: IconName }> = {
  fact: { label: '发生的事', sub: '可以观察或核对的信息', color: '#47718C', soft: '#E9F2F7', icon: 'eye' },
  feeling: { label: '我的感受', sub: '此刻的情绪和体验', color: '#A55E72', soft: '#F7EAF0', icon: 'heart' },
  guess: { label: '我的推测', sub: '对原因、动机或未来的解释', color: '#6F6591', soft: '#EEEAF5', icon: 'cloud' },
  action: { label: '我能做的', sub: '自己可以执行的行动', color: '#557D6A', soft: '#EAF2ED', icon: 'figure' },
};
function safeDecisionSourceLabel(label?: string) { if (!label) return '手动整理'; if (/联网|DeepSeek|候选|建议/.test(label)) return '建议候选'; return '手动整理'; }
function cleanDisplayText(value?: string) { return String(value || '').replace(/本地演示：只按规则分开看，未调用模型。/g, '基础整理结果').replace(/本地演示/g, '基础整理'); }

const screenList: { key: Screen; label: string; note: string }[] = [
  { key: 'home', label: 'HM01 当下', note: '新建 / 草稿 / 继续' },
  { key: 'input', label: 'HM02 记录输入', note: '文字 / 语音 / 保存' },
  { key: 'classify', label: 'HM03 语句分类', note: '四类分支 / 原句' },
  { key: 'clarify', label: 'HM04 按需澄清', note: '问题 / 跳过 / 历史' },
  { key: 'basis', label: '依据确认', note: '明确 / 线索 / 说不清' },
  { key: 'cloudReview', label: '结果确认', note: '结果 / 编辑' },
  { key: 'decision', label: '做个选择', note: '候选 / 点选 / 改写' },
  { key: 'settle', label: 'HM05 收束处理', note: '行动 / 晚点 / 放下' },
  { key: 'summary', label: 'HM06 本次小结', note: '已知 / 解释 / 不确定' },
  { key: 'review', label: 'A01 回看', note: '搜索 / 筛选 / 续接' },
  { key: 'account', label: '账户', note: '权益 / Plus / 外观' },
  { key: 'plus', label: '会员订阅', note: '月付 / 年付 / 说明' },
];

function Icon({ name, size = 20, stroke = 'currentColor' }: { name: IconName; size?: number; stroke?: string }) {
  const a = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke, strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  const p: Record<IconName, ReactNode> = {
    pen: <><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" /></>,
    mic: <><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10v1a7 7 0 0 0 14 0v-1M12 18v4M8 22h8" /></>,
    back: <path d="m15 18-6-6 6-6" />,
    more: <><circle cx="5" cy="12" r="1" fill={stroke} stroke="none" /><circle cx="12" cy="12" r="1" fill={stroke} stroke="none" /><circle cx="19" cy="12" r="1" fill={stroke} stroke="none" /></>,
    dot: <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="2.5" fill={stroke} stroke="none" /></>,
    clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3 2" /></>,
    user: <><circle cx="12" cy="8" r="3.5" /><path d="M4.5 20c.7-4 3.2-6 7.5-6s6.8 2 7.5 6" /></>,
    search: <><circle cx="10.8" cy="10.8" r="6.3" /><path d="m16 16 4.5 4.5" /></>,
    x: <path d="m6 6 12 12M18 6 6 18" />,
    check: <path d="m5 12 4.2 4.2L19 6.5" />,
    right: <path d="m9 18 6-6-6-6" />,
    down: <path d="m6 9 6 6 6-6" />,
    spark: <><path d="m12 3 1.3 3.7L17 8l-3.7 1.3L12 13l-1.3-3.7L7 8l3.7-1.3L12 3Z" /><path d="m19 14 .8 2.2L22 17l-2.2.8L19 20l-.8-2.2L16 17l2.2-.8L19 14Z" /></>,
    heart: <path d="M20.8 8.7c0 5-8.8 10.3-8.8 10.3S3.2 13.7 3.2 8.7A4.7 4.7 0 0 1 12 6.1a4.7 4.7 0 0 1 8.8 2.6Z" />,
    eye: <><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" /><circle cx="12" cy="12" r="2.5" /></>,
    leaf: <><path d="M20 4C12 4 5.5 8 5.5 15.5c0 2 .7 3.5.7 3.5S9 11 20 8" /><path d="M4 21c1-4 3-7 7-9" /></>,
    plus: <path d="M12 5v14M5 12h14" />,
    sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
    moon: <path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5 8.5 8.5 0 1 0 20.5 14.2Z" />,
    monitor: <><rect x="3" y="4" width="18" height="13" rx="2" /><path d="M8 21h8M12 17v4" /></>,
    rotate: <><path d="M4 11a8 8 0 1 1 2.3 6.7" /><path d="M4 4v7h7" /></>,
    ban: <><circle cx="12" cy="12" r="8.5" /><path d="m6 6 12 12" /></>,
    play: <path d="m8 5 11 7-11 7Z" />,
    file: <><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z" /><path d="M14 3v6h6M8 13h8M8 17h6" /></>,
    history: <><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5M12 7v5l3 2" /></>,
    list: <><path d="M8 6h13M8 12h13M8 18h13" /><circle cx="3.5" cy="6" r="1" fill={stroke} stroke="none" /><circle cx="3.5" cy="12" r="1" fill={stroke} stroke="none" /><circle cx="3.5" cy="18" r="1" fill={stroke} stroke="none" /></>,
    cloud: <path d="M7.5 18a4 4 0 0 1-.5-7.97A5.5 5.5 0 0 1 18 9.5a3.2 3.2 0 0 1 .5 8.5H7.5Z" />,
    help: <><circle cx="12" cy="12" r="8.5" /><path d="M9.8 9a2.5 2.5 0 1 1 3.8 2.1c-.9.5-1.4 1.1-1.4 2" /><path d="M12 16.5h.01" /></>,
    figure: <><circle cx="12" cy="4" r="2" /><path d="M12 7v5M12 8.5 9 11M12 8.5l3 2.5M12 12l-2.5 7M12 12l2.5 7" /></>,
  };
  return <svg {...a}>{p[name]}</svg>;
}

function StatusGlyph({ name, size }: { name: keyof typeof STATUS_ICONS; size: number }) { const icon = STATUS_ICONS[name]; return <svg width={size} height={size} viewBox={icon.viewBox} fill="currentColor" aria-hidden="true" focusable="false"><path d={icon.path} /></svg>; }
function StatusBar() { return <div className="statusbar"><span>9:41</span><div className="status-icons" aria-hidden="true"><StatusGlyph name="cell" size={16} /><StatusGlyph name="wifi" size={16} /><StatusGlyph name="battery" size={17} /></div></div>; }

function BottomNav({ active, onNav }: { active: Screen; onNav: (s: Screen) => void }) {
  const tabs = [{ key: 'home' as Screen, label: '当下', icon: 'dot' as IconName }, { key: 'review' as Screen, label: '回看', icon: 'clock' as IconName }, { key: 'account' as Screen, label: '账户', icon: 'user' as IconName }];
  const listRef = useRef<HTMLDivElement>(null);
  const [indicator, setIndicator] = useState({ x: 0, width: 0 });
  const [popping, setPopping] = useState(false);
  const popTimer = useRef<number | null>(null);
  const measure = useCallback(() => { const el = listRef.current?.querySelector<HTMLElement>(`[data-tab="${active}"]`); if (el) setIndicator({ x: el.offsetLeft, width: el.offsetWidth }); }, [active]);
  useEffect(() => { measure(); const id = window.setTimeout(measure, 80); window.addEventListener('resize', measure, { passive: true }); return () => { window.clearTimeout(id); window.removeEventListener('resize', measure); }; }, [measure]);
  const select = (key: Screen) => { if (key === active) return; setPopping(false); if (popTimer.current) window.clearTimeout(popTimer.current); requestAnimationFrame(() => { setPopping(true); popTimer.current = window.setTimeout(() => setPopping(false), 740); }); onNav(key); };
  return <nav className="bottom-nav" aria-label="主导航"><div className="nav-list" ref={listRef}><span className={'nav-indicator ' + (popping ? 'pop' : '')} style={{ transform: `translate3d(${indicator.x}px, 0, 0)`, width: indicator.width || undefined }} aria-hidden="true" />{tabs.map(t => <button key={t.key} data-tab={t.key} aria-label={t.label} className={'nav-item ' + (active === t.key ? 'active' : '')} onClick={() => select(t.key)}><Icon name={t.icon} size={19} /></button>)}</div></nav>;
}

function Header({ title, onBack, right }: { title: string; onBack?: () => void; right?: ReactNode }) { return <div className="app-header"><div className="header-side">{onBack && <button className="icon-button" onClick={onBack} aria-label="返回"><Icon name="back" size={22} /></button>}</div><div className="header-title">{title}</div><div className="header-side right">{right || null}</div></div>; }
function Primary({ children, disabled, onClick }: { children: ReactNode; disabled?: boolean; onClick?: () => void }) { return <button className="primary-button" disabled={disabled} onClick={onClick}>{children}</button>; }
function Sheet({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) { useEffect(() => { if (!open) return; const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); }; document.addEventListener('keydown', onKey); return () => document.removeEventListener('keydown', onKey); }, [open, onClose]); if (!open) return null; return <div className="sheet-layer"><button className="sheet-backdrop" aria-label="关闭" onClick={onClose} /><section className="bottom-sheet" role="dialog" aria-modal="true"><div className="sheet-handle" />{children}</section></div>; }
function Toast({ text, undo, onUndo }: { text: string; undo?: boolean; onUndo?: () => void }) { return <div className="toast"><span>{text}</span>{undo && <button onClick={onUndo}>撤销</button>}</div>; }
function Keyboard({ onKey }: { onKey: (k: string) => void }) { const rows = [['Q','W','E','R','T','Y','U','I','O','P'],['A','S','D','F','G','H','J','K','L'],['Z','X','C','V','B','N','M','⌫']]; return <div className="keyboard-dock" aria-hidden="true"><div className="keyboard-caption">模拟键盘</div>{rows.map((r, i) => <div className="key-row" key={i}>{r.map(k => <button key={k} onClick={() => onKey(k)}>{k}</button>)}</div>)}<div className="key-row"><button onClick={() => onKey(' ')}>空格</button></div></div>; }
function TypeCard({ type, selected, onClick }: { type: TypeKey; selected: boolean; onClick: () => void }) { const m = typeMeta[type]; return <button className={'type-card ' + (selected ? 'selected' : '')} onClick={onClick} style={{ '--type': m.color, '--type-soft': m.soft } as CSSProperties}><span className="type-icon" style={{ color: m.color, background: m.soft }}><Icon name={m.icon} size={21} /></span><span className="type-copy"><strong>{m.label}</strong><small>{m.sub}</small></span><span className={'radio-dot ' + (selected ? 'checked' : '')} style={selected ? { background: m.color, borderColor: m.color } : {}}>{selected && <Icon name="check" size={13} stroke="#fff" />}</span></button>; }

function Home({ drafts, onWrite, onSpeak, onContinue, onViewAll, onExample, onNav }: { drafts: LucidRecord[]; onWrite: () => void; onSpeak: () => void; onContinue: (id: string) => void; onViewAll: () => void; onExample: () => void; onNav: (s: Screen) => void }) {
  return <div className="screen home-screen"><StatusBar /><div className="brand-row"><span className="brand">LUCID</span></div><div className="home-content">{drafts.length ? <><div className="home-hero"><h1>此刻，<br />什么让你有点挂心？</h1><p>想到什么，就先记下来。</p></div><div className="draft-list">{drafts.slice(0, 1).map(r => <button className="draft-card" key={r.id} onClick={() => onContinue(r.id)}><div className="draft-meta"><span className={'mini-tag ' + (r.status === 'organizing' ? 'success' : 'saffron')}>{r.status === 'organizing' ? '整理中' : '草稿'}</span><span>{new Date(r.updatedAt).toLocaleDateString('zh-CN')}</span></div><p>{r.originalText}</p></button>)}{drafts.length > 1 && <button className="text-button subtle all-drafts-link" onClick={onViewAll}>查看全部草稿 · {drafts.length} 条</button>}</div><div className="home-actions"><button className="soft-action" onClick={onWrite}><Icon name="pen" size={19} />写下来</button><button className="soft-action" onClick={onSpeak}><Icon name="mic" size={19} />说一句</button></div></> : <><div className="home-hero centered"><span className="home-mark"><Icon name="spark" size={27} /></span><h1>此刻，<br />什么让你有点挂心？</h1><p>想到什么，就先记下来。</p></div><div className="home-actions stacked"><Primary onClick={onWrite}><Icon name="pen" size={20} />写下来</Primary><button className="secondary-button" onClick={onSpeak}><Icon name="mic" size={20} />说一句</button></div></>}<button className="text-button example-link" onClick={onExample}>先试试一个例子</button></div><BottomNav active="home" onNav={onNav} /></div>;
}

function InputScreen({ text, setText, status, onBack, onSave, onOrganize, onTogether, onDecision, onMic, keyboard, setKeyboard, onRetry }: { text: string; setText: (v: string) => void; status: SaveState; onBack: () => void; onSave: () => void; onOrganize: () => void; onTogether: () => void; onDecision: () => void; onMic: () => void; keyboard: boolean; setKeyboard: (v: boolean) => void; onRetry: () => void }) {
  const areaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (areaRef.current) { areaRef.current.style.height = 'auto'; areaRef.current.style.height = Math.min(areaRef.current.scrollHeight, 420) + 'px'; } }, [text]);
  const key = (k: string) => k === '⌫' ? setText(text.slice(0, -1)) : setText(text + k);
  return <div className={'screen input-screen ' + (keyboard ? 'keyboard-open' : '')}><StatusBar /><Header title="写下让你挂心的事" onBack={onBack} /><div className="scroll-area input-scroll"><div className="editor-card"><textarea ref={areaRef} value={text} onChange={e => setText(e.target.value)} onFocus={() => { if (window.innerWidth > 740) setKeyboard(true); }} placeholder="想到什么，就先写下来。" /><div className="editor-footer">{text.trim() ? <button className={'save-status ' + status} onClick={status === 'failed' ? onRetry : undefined} disabled={status !== 'failed'}>{status === 'failed' ? <><Icon name="rotate" size={14} />保存失败，重试</> : status === 'saving' ? <><span className="spinner" />正在保存…</> : <><Icon name="check" size={14} />已保存</>}</button> : <span />}<span className={'count ' + (text.length > MAX_ORIGINAL_UTF16 ? 'over-limit' : '')}>{text.length}/{MAX_ORIGINAL_UTF16}</span></div></div>{text.length > 140 && <p className="long-hint">长文本可在输入区内滚动；内容过长时仍可保存或手动整理。</p>}</div><div className="bottom-area"><div className="input-action-row"><Primary disabled={isBlank(text)} onClick={onTogether}>陪你理理</Primary><button className="voice-button" aria-label="语音输入" onClick={onMic}><span className="voice-visual"><Icon name="mic" size={20} /></span></button></div><div className="input-more-actions"><button className="text-button" onClick={onOrganize}>手动整理</button><button className="text-button" onClick={onDecision}>做个选择</button><button className="text-button" onClick={onSave}>保存退出</button></div></div>{keyboard && <Keyboard onKey={key} />}</div>;
}

function DecisionScreen({ original, options, selectedId, setSelectedId, setOptions, loading, error, sourceLabel, onBack, onGenerate, onSave, cloudConfigured, lengthError }: { original: string; options: DecisionChoice[]; selectedId: string; setSelectedId: (v: string) => void; setOptions: (v: DecisionChoice[]) => void; loading: boolean; error: string; sourceLabel: string; onBack: () => void; onGenerate: () => void; onSave: () => void; cloudConfigured: boolean; lengthError: string }) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [editError, setEditError] = useState('');
  const [manualDraft, setManualDraft] = useState('');
  const selected = options.find(o => o.id === selectedId) || null;
  const update = (id: string, text: string) => {
    const value = text.trim();
    if (!value) { setEditError('选项不能是空白'); return; }
    setOptions(options.map(o => o.id === id ? { ...o, text: value, source: 'manual' as const, quote: undefined } : o));
    setEditingId(null); setEditError('');
  };
  const add = () => {
    const value = manualDraft.trim();
    if (!value) return;
    const id = `manual-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setOptions([...options, { id, text: value, source: 'manual' as const }]);
    setManualDraft(''); setSelectedId(id);
  };
  const addEmpty = () => {
    const id = `manual-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setOptions([...options, { id, text: '', source: 'manual' as const }]);
    setEditingId(id); setDraft(''); setEditError('');
  };
  return <div className="screen"><StatusBar /><Header title="做个选择" onBack={onBack} /><div className="scroll-area decision"><div className="sentence-card compact"><span className="eyebrow">本次选择原文</span><p>{original}</p></div><div className="decision-head"><h2 className="question compact">先看看你在权衡什么。</h2><small>{sourceLabel}</small></div><div className="decision-generate"><button className="secondary-button" onClick={onGenerate} disabled={loading || Boolean(lengthError)}>生成候选</button><small>{cloudConfigured ? '会使用本次原文生成候选' : '暂时不可用，可手动填写'}</small>{lengthError && <p className="cloud-warning">{lengthError}</p>}</div>{loading && <div className="decision-loading"><span className="spinner" />正在整理…</div>}{error && <div className="cloud-warning">{error}<button className="text-button" onClick={onGenerate}>重试</button></div>}<div className="decision-card-list">{options.map(o => <div className={'decision-card ' + (selectedId === o.id ? 'selected' : '')} key={o.id}><button className="decision-choice" onClick={() => setSelectedId(o.id)}><span className="decision-radio">{selectedId === o.id ? '●' : '○'}</span><span><strong>{o.text || '写一个选项'}</strong><small>{o.source === 'original' ? '来自原文' : o.source === 'manual' ? '我写的' : '建议候选'}</small></span></button><div className="decision-card-actions"><button className="text-button" onClick={() => { setEditingId(editingId === o.id ? null : o.id); setDraft(o.text); setEditError(''); }}>{editingId === o.id ? '收起' : '改写'}</button></div>{editingId === o.id && <div className="decision-edit"><textarea value={draft} onChange={e => setDraft(e.target.value)} placeholder="按自己的话修改这个选项" autoFocus /><Primary disabled={!draft.trim()} onClick={() => update(o.id, draft)}>保存修改</Primary>{editError && <div className="cloud-warning">{editError}</div>}</div>}</div>)}</div><div className="decision-manual"><label>直接写一个选项</label><textarea value={manualDraft} onChange={e => setManualDraft(e.target.value)} placeholder="不用等候选，也可以现在手写" /><button className="text-button" disabled={!manualDraft.trim()} onClick={add}>添加为候选</button><button className="text-button add-option" onClick={addEmpty}><Icon name="plus" size={16} />添加一个选项</button></div><p className="muted-note decision-note">选中只是记下此刻的倾向，不会自动创建待办；没有唯一正确的选项。</p><div className="bottom-area"><Primary disabled={!selected || !selected.text.trim()} onClick={onSave}>收个尾</Primary></div></div></div>;
}

function Classify({ text, selected, setSelected, onBack, onContinue, onExamples, onUnsure, onSplit }: { text: string; selected: TypeKey | null; setSelected: (t: TypeKey) => void; onBack: () => void; onContinue: () => void; onExamples: () => void; onUnsure: () => void; onSplit: () => void }) {
  return <div className="screen"><StatusBar /><Header title="理一理" onBack={onBack} /><div className="scroll-area classify"><div className="sentence-card full"><span className="eyebrow">原文</span><p>{text}</p></div><h2 className="question">这段里，你想先看哪一部分？</h2><div className="type-list">{(Object.keys(typeMeta) as TypeKey[]).map(t => <TypeCard key={t} type={t} selected={selected === t} onClick={() => setSelected(t)} />)}</div><div className="aux-row"><button className="text-button" onClick={onUnsure}>分不清</button><button className="text-button" onClick={onSplit}>分开看看 <Icon name="right" size={15} /></button><button className="text-button" onClick={onExamples}>看例子 <Icon name="right" size={15} /></button></div><div className="bottom-area"><Primary disabled={!selected} onClick={onContinue}>继续</Primary></div></div></div>;
}

function FragmentClassify({ text, fragments, activeId, setActiveId, setFragments, onBack, onContinue, onExamples }: { text: string; fragments: Fragment[]; activeId: string; setActiveId: (id: string) => void; setFragments: (fragments: Fragment[]) => void; onBack: () => void; onContinue: () => void; onExamples: () => void }) {
  const [dismissed, setDismissed] = useState<Record<string, boolean>>({});
  const active = fragments.find(f => f.id === activeId) || null;
  const setType = (id: string, type: TypeKey) => setFragments(fragments.map(f => f.id === id ? { ...f, type, confirmation: 'confirmed' } : f));
  const setUncertain = (id: string) => setFragments(fragments.map(f => f.id === id ? { ...f, confirmation: 'uncertain' } : f));
  const split = (id: string) => {
    const i = fragments.findIndex(f => f.id === id); const f = fragments[i]; if (!f || f.text.length < 4) return;
    const mid = f.text.search(/[，,]/) > 0 ? f.text.search(/[，,]/) : Math.floor(f.text.length / 2);
    const leftText = f.text.slice(0, mid + 1).trim(); const rightText = f.text.slice(mid + 1).trim(); if (!leftText || !rightText) return;
    const left = { ...f, id: f.id + 'a', text: leftText, sourceEnd: f.sourceStart + leftText.length, confirmed: false, confirmation: 'suggested' as const };
    const right = { ...f, id: f.id + 'b', text: rightText, sourceStart: f.sourceStart + leftText.length, confirmed: false, confirmation: 'suggested' as const };
    setFragments([...fragments.slice(0, i), left, right, ...fragments.slice(i + 1)]); setActiveId(left.id);
  };
  const merge = (id: string) => {
    const i = fragments.findIndex(f => f.id === id); const f = fragments[i]; const next = fragments[i + 1]; if (!f || !next) return;
    const merged = { ...f, id: f.id + 'm', text: (f.text + next.text).trim(), sourceEnd: next.sourceEnd, confirmed: false, confirmation: 'suggested' as const };
    setFragments([...fragments.slice(0, i), merged, ...fragments.slice(i + 2)]); setActiveId(merged.id);
  };
  const renderOriginal = () => {
    if (!fragments.length) return <p>{text}</p>;
    const nodes: ReactNode[] = []; let cursor = 0;
    fragments.forEach((f, i) => {
      if (f.sourceStart > cursor) nodes.push(<span key={'gap' + i}>{text.slice(cursor, f.sourceStart)}</span>);
      const m = typeMeta[f.type];
      nodes.push(<button key={f.id} className={'seg ' + (activeId === f.id ? 'active' : '')} style={{ '--seg': m.soft, '--seg-ink': m.color } as CSSProperties} onClick={() => setActiveId(f.id)}>{text.slice(f.sourceStart, f.sourceEnd)}<small>{m.label}</small></button>);
      cursor = f.sourceEnd;
    });
    if (cursor < text.length) nodes.push(<span key="tail">{text.slice(cursor)}</span>);
    return <div className="segmented-text">{nodes}</div>;
  };
  return <div className="screen"><StatusBar /><Header title="分一分" onBack={onBack} right={<button className="text-button" onClick={onExamples}>看例子</button>} /><div className="scroll-area classify"><div className="sentence-card full"><span className="eyebrow">完整原文 · 点击片段或卡片联动</span>{renderOriginal()}</div><h2 className="question">这段话里，分别有什么？</h2><div className="fragment-list">{fragments.map(f => {
    const m = typeMeta[f.type];
    const selected = activeId === f.id;
    const warning = selected && f.suggestedType ? mismatchWarning(f.suggestedType, f.type) : null;
    return <div className={'fragment-card ' + (selected ? 'active' : '')} key={f.id} onClick={() => setActiveId(f.id)} style={{ '--type': m.color, '--type-soft': m.soft } as CSSProperties}>
      <div className="fragment-card-top"><span className="type-pill" style={{ background: m.soft, color: m.color }}>{m.label}</span>{f.confirmation === 'uncertain' && <span className="uncertain-pill">待确认</span>}<span className="fragment-index">{fragments.indexOf(f) + 1}</span></div>
      <p>{f.text}</p><div className="type-chips">{(Object.keys(typeMeta) as TypeKey[]).map(t => <button key={t} className={'type-chip ' + (f.type === t ? 'selected' : '')} onClick={e => { e.stopPropagation(); setType(f.id, t); }} style={f.type === t ? { background: typeMeta[t].soft, color: typeMeta[t].color, borderColor: typeMeta[t].color } : {}}>{typeMeta[t].label}</button>)}</div>
      {selected && warning && !dismissed[f.id] && <div className="classification-explain warning"><p>{warning}</p><div className="warning-actions"><button onClick={e => { e.stopPropagation(); if (f.suggestedType) setType(f.id, f.suggestedType); setDismissed(v => ({ ...v, [f.id]: true })); }}>调整分类</button><button onClick={e => { e.stopPropagation(); setDismissed(v => ({ ...v, [f.id]: true })); }}>保留我的选择</button></div></div>}
      {selected && (!warning || dismissed[f.id]) && <div className="classification-explain">{explainFor(f.type, f.text)}</div>}
      {selected && <div className="fragment-actions"><button onClick={e => { e.stopPropagation(); split(f.id); }}>拆分</button><button onClick={e => { e.stopPropagation(); merge(f.id); }}>合并下一条</button><button onClick={e => { e.stopPropagation(); setUncertain(f.id); }}>待确认</button></div>}
    </div>;
  })}</div><div className="aux-row"><button className="text-button" onClick={onBack}>返回原文</button><span className="muted-note">颜色只是辅助，文字标签才是分类。</span></div><div className="bottom-area"><Primary disabled={!fragments.length} onClick={onContinue}>确认并继续</Primary></div></div></div>;
}

function FragmentClassifyV3({ text, replyText = '', fragments, setFragments, onBack, onContinue, onExamples, onCloud }: { text: string; replyText?: string; fragments: Fragment[]; setFragments: (fragments: Fragment[]) => void; onBack: () => void; onContinue: () => void; onExamples: () => void; onCloud: () => void }) {
  const [showOriginal, setShowOriginal] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<Record<string, boolean>>({});
  const editing = fragments.find(f => f.id === editingId) || null;
  const groups = (['fact', 'feeling', 'guess', 'action'] as TypeKey[]).map(type => ({ type, items: fragments.filter(f => f.type === type) })).filter(g => g.items.length);
  const update = (id: string, patch: Partial<Fragment>) => setFragments(fragments.map(f => f.id === id ? { ...f, ...patch, source: 'manual', confirmation: 'confirmed' } : f));
  const split = (id: string) => {
    const i = fragments.findIndex(f => f.id === id); const f = fragments[i]; if (!f || f.text.length < 6) return;
    const raw = f.text; const cut = raw.search(/[，,]/) > 0 ? raw.search(/[，,]/) + 1 : Math.floor(raw.length / 2);
    const leftText = raw.slice(0, cut).trim(); const rightText = raw.slice(cut).trim(); if (!leftText || !rightText) return;
    const left: Fragment = { ...f, id: f.id + 'a', text: leftText, sourceEnd: f.sourceStart + leftText.length, source: 'manual', confirmed: true, confirmation: 'confirmed' };
    const right: Fragment = { ...f, id: f.id + 'b', text: rightText, sourceStart: f.sourceStart + leftText.length, source: 'manual', confirmed: true, confirmation: 'confirmed' };
    setFragments([...fragments.slice(0, i), left, right, ...fragments.slice(i + 1)]); setEditingId(left.id);
  };
  const merge = (id: string) => {
    const i = fragments.findIndex(f => f.id === id); const f = fragments[i]; const next = fragments[i + 1]; if (!f || !next) return;
    const merged: Fragment = { ...f, id: f.id + 'm', text: f.text + next.text, sourceEnd: next.sourceEnd, source: 'manual', confirmed: true, confirmation: 'confirmed' };
    setFragments([...fragments.slice(0, i), merged, ...fragments.slice(i + 2)]); setEditingId(merged.id);
  };
  const renderOriginal = () => {
    const originalFragments = fragments.filter(f => f.origin !== 'reply');
    if (!originalFragments.length) return <p>{text}</p>;
    const nodes: ReactNode[] = []; let cursor = 0;
    originalFragments.forEach((f, i) => {
      if (f.sourceStart > cursor) nodes.push(<span key={'g' + i}>{text.slice(cursor, f.sourceStart)}</span>);
      const m = typeMeta[f.type];
      nodes.push(<button key={f.id} className={'seg ' + (f.confirmation === 'uncertain' ? 'uncertain' : '')} style={{ '--seg': m.soft, '--seg-ink': m.color } as CSSProperties} onClick={() => setEditingId(f.id)}>{text.slice(f.sourceStart, f.sourceEnd)}<small>{m.label}</small></button>);
      cursor = f.sourceEnd;
    });
    if (cursor < text.length) nodes.push(<span key="tail">{text.slice(cursor)}</span>);
    return <div className="segmented-text">{nodes}</div>;
  };
  const renderReply = () => {
    const replyFragments = fragments.filter(f => f.origin === 'reply');
    if (!replyFragments.length || !replyText) return null;
    const nodes: ReactNode[] = []; let cursor = 0;
    replyFragments.forEach((f, i) => {
      if (f.sourceStart > cursor) nodes.push(<span key={'rg' + i}>{replyText.slice(cursor, f.sourceStart)}</span>);
      const m = typeMeta[f.type];
      nodes.push(<button key={f.id} className={'seg ' + (f.confirmation === 'uncertain' ? 'uncertain' : '')} style={{ '--seg': m.soft, '--seg-ink': m.color } as CSSProperties} onClick={() => setEditingId(f.id)}>{replyText.slice(f.sourceStart, f.sourceEnd)}<small>{m.label}</small></button>);
      cursor = f.sourceEnd;
    });
    if (cursor < replyText.length) nodes.push(<span key="rtail">{replyText.slice(cursor)}</span>);
    return <div className="segmented-text">{nodes}</div>;
  };
  return <div className="screen"><StatusBar /><Header title="分一分" onBack={onBack} right={<button className="text-button" onClick={onExamples}>看例子</button>} /><div className="scroll-area classify"><h2 className="question compact">我们分开看看。</h2><p className="muted-note frame-note">这些是这段记录里可以分别看见的部分；点击任意片段可以调整分类。</p>{groups.map(group => <section className="fragment-group" key={group.type}><div className="fragment-group-title"><span className="type-dot" style={{ background: typeMeta[group.type].color }} />{typeMeta[group.type].label}<small>{group.items.length} 段 · {group.items.every(i => i.source === 'cloud') ? '建议结果' : group.items.every(i => i.source === 'manual') ? '手动整理' : '基础整理'}</small></div>{group.items.map(f => <button key={f.id} className={'fragment-line ' + (f.confirmation === 'uncertain' ? 'uncertain' : '')} onClick={() => setEditingId(f.id)}><span>{f.text}</span>{f.confirmation === 'uncertain' && <small>待确认</small>}</button>)}</section>)}<div className="cloud-entry-row"><button className="cloud-entry" onClick={onCloud}><Icon name="spark" size={16} />帮我分开看</button></div><div className="original-toggle-row"><button className="text-button" onClick={() => setShowOriginal(v => !v)}>{showOriginal ? '收起原文' : '查看原文'} <Icon name={showOriginal ? 'down' : 'right'} size={16} /></button></div>{showOriginal && <div className="sentence-card original-panel"><span className="eyebrow">完整原文</span>{renderOriginal()}{renderReply() && <><span className="eyebrow reply-eyebrow">补答</span>{renderReply()}</>}</div>}<div className="bottom-area"><Primary disabled={!fragments.length} onClick={onContinue}>继续理一理</Primary></div></div><Sheet open={!!editing} onClose={() => setEditingId(null)}>{editing && <><div className="sheet-heading"><h3>调整这段</h3><button className="icon-button tiny" onClick={() => setEditingId(null)}><Icon name="x" size={18} /></button></div><div className="fragment-edit-text">{editing.text}</div><div className="fragment-edit-types">{(Object.keys(typeMeta) as TypeKey[]).map(t => <button key={t} className={'fragment-edit-type ' + (editing.type === t ? 'selected' : '')} onClick={() => update(editing.id, { type: t, confirmation: 'confirmed' })} style={editing.type === t ? { borderColor: typeMeta[t].color, background: typeMeta[t].soft, color: typeMeta[t].color } : {}}><span className="type-dot" style={{ background: typeMeta[t].color }} />{typeMeta[t].label}</button>)}</div>{editing.suggestedType && editing.suggestedType !== editing.type && !dismissed[editing.id] && <div className="classification-explain warning"><p>{mismatchWarning(editing.suggestedType, editing.type)}</p><div className="warning-actions"><button onClick={() => update(editing.id, { type: editing.suggestedType, confirmation: 'confirmed' })}>调整分类</button><button onClick={() => setDismissed(v => ({ ...v, [editing.id]: true }))}>保留我的选择</button></div></div>}{(!editing.suggestedType || editing.suggestedType === editing.type || dismissed[editing.id]) && <div className="classification-explain">{explainFor(editing.type, editing.text)}</div>}<div className="fragment-more"><button onClick={() => split(editing.id)}>拆分</button><button onClick={() => merge(editing.id)}>合并下一条</button><button onClick={() => update(editing.id, { confirmation: 'uncertain' })}>标记待确认</button></div><Primary onClick={() => setEditingId(null)}>确认</Primary></>}</Sheet></div>;
}

function BasisScreen({ state, guessText, setState, onBack, onContinue }: { state: 'clear' | 'some' | 'unclear' | null; guessText?: string; setState: (v: 'clear' | 'some' | 'unclear') => void; onBack: () => void; onContinue: () => void }) {
  const opts: { key: 'clear' | 'some' | 'unclear'; title: string; sub: string; icon: IconName }[] = [{ key: 'clear', title: '有明确依据', sub: '可以指出具体发生了什么', icon: 'eye' }, { key: 'some', title: '有一些线索，但还不能确定', sub: '继续区分已知和未知', icon: 'search' }, { key: 'unclear', title: '目前还说不清', sub: '保留不确定，也可以继续', icon: 'clock' }];
  return <div className="screen"><StatusBar /><Header title="依据确认" onBack={onBack} /><div className="scroll-area settle"><div className="sentence-card compact"><span className="eyebrow">关于你的推测</span><p>{guessText ? `你刚才写：「${guessText}」。` : '你刚才写下的这个推测。'}</p></div><h2 className="question">这个判断现在处在什么状态？</h2><div className="settle-list">{opts.map(o => <button key={o.key} className={'settle-option ' + (state === o.key ? 'selected' : '')} onClick={() => setState(o.key)}><span className="settle-icon"><Icon name={o.icon} size={21} /></span><span className="type-copy"><strong>{o.title}</strong><small>{o.sub}</small></span><span className="radio-dot" /></button>)}</div><div className="bottom-area"><Primary disabled={!state} onClick={onContinue}>继续</Primary><button className="text-button" onClick={onBack}>返回澄清</button></div></div></div>;
}


function Clarify({ question, answer, setAnswer, rounds, history, setHistory, onBack, onSubmit, onSkip }: { question: string; answer: string; setAnswer: (v: string) => void; rounds: { question: string; answer: string; skipped: boolean }[]; history: boolean; setHistory: (v: boolean) => void; onBack: () => void; onSubmit: () => void; onSkip: () => void }) {
  const quick = question.includes('对方') ? ['有明确说明', '没有明确说明', '还不确定'] : question.includes('具体哪里') ? ['还没具体想过', '我知道具体是哪一部分'] : [];
  return <div className="screen"><StatusBar /><Header title="按需澄清" onBack={onBack} /><div className="scroll-area clarify"><div className="question-card"><span className="eyebrow">补充</span><h2 className="question compact">{question}</h2><p className="muted-note">不一定非要知道答案；跳过也能继续。</p></div>{quick.length > 0 && <div className="quick-row">{quick.map(q => <button key={q} className={answer === q ? 'selected' : ''} onClick={() => setAnswer(q)}>{q}</button>)}</div>}<div className="answer-card"><textarea value={answer} onChange={e => setAnswer(e.target.value)} placeholder="写下你确定的部分，不必完整。" /><span className="count">{answer.length}/500</span></div><div className="skip-row"><button className="text-button" onClick={onSkip}>还不确定，先跳过</button></div>{rounds.length > 0 && <button className="history-row" onClick={() => setHistory(!history)}><span><Icon name="history" size={18} />之前的澄清</span><Icon name={history ? 'down' : 'right'} size={17} /></button>}{history && <div className="history-panel">{rounds.map((r, i) => <div className="round-item" key={i}><small>{r.skipped ? '跳过' : '已填写'}</small><p>{r.question}</p><p>{r.skipped ? '这次先不回答。' : r.answer}</p></div>)}</div>}<div className="bottom-area"><Primary disabled={!answer.trim()} onClick={onSubmit}>收个尾</Primary><button className="text-button">保存退出</button></div></div></div>;
}

function Settle({ choice, setChoice, actionText, setActionText, onBack, onContinue, onSaveLater, originalText, basis }: { choice: SummaryKind | null; setChoice: (v: SummaryKind) => void; actionText: string; setActionText: (v: string) => void; onBack: () => void; onContinue: () => void; onSaveLater: () => void; originalText: string; basis?: 'clear' | 'some' | 'unclear' | null }) {
  const options: { key: SummaryKind; title: string; sub: string; icon: IconName }[] = [
    { key: 'action', title: basis === 'clear' ? '处理已发生的事' : '做一小步', sub: basis === 'clear' ? '确认问题后，做一件能完成的小事' : '把理解变成一个小行动', icon: 'pen' },
    { key: 'late', title: '补一个必要信息', sub: '记录最关键的待确认信息', icon: 'search' },
    { key: 'letgo', title: '允许暂时不知道', sub: '现在不需要答案，也可以收束', icon: 'leaf' },
  ];
  return <div className="screen"><StatusBar /><Header title="收个尾" onBack={onBack} /><div className="scroll-area settle"><div className="sentence-card compact"><span className="eyebrow">这次整理的原文</span><p className="clamp-3">{originalText}</p></div>{basis && <div className="basis-badge">依据状态：{basis === 'clear' ? '有明确依据' : basis === 'some' ? '有一些线索' : '目前还说不清'}</div>}<h2 className="question">接下来怎么处理？</h2><div className="settle-list">{options.map(o => <button key={o.key} className={'settle-option ' + (choice === o.key ? 'selected' : '')} onClick={() => setChoice(o.key)}><span className="settle-icon"><Icon name={o.icon} size={21} /></span><span className="type-copy"><strong>{o.title}</strong><small>{o.sub}</small></span><span className="radio-dot" /></button>)}</div>{choice === 'action' && <div className="action-input-card"><label>先做哪一小步？</label><textarea value={actionText} onChange={e => setActionText(e.target.value)} placeholder="例如：先把手头这件事做完，晚点再看手机" /><small>不用很大，一件能完成的小事就可以。</small></div>}{choice === 'late' && <div className="action-input-card"><label>最需要确认的信息是什么？</label><textarea value={actionText} onChange={e => setActionText(e.target.value)} placeholder="例如：等 HR 明确通知结果" /><small>只记录最关键的一条，不要求反复求证。</small></div>}<div className="bottom-area"><Primary disabled={!choice || (choice === 'action' && !actionText.trim())} onClick={onContinue}>继续</Primary><button className="text-button" onClick={onSaveLater}>先记着退出</button></div></div></div>;
}

function ResultCards({ result, onEditResult, edited = false, saved = false }: { result: ReturnType<typeof getResult>; onEditResult: () => void; edited?: boolean; saved?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const cards = [
    { key: 'known', label: '已知', icon: 'eye' as IconName, text: cleanDisplayText(result.known) },
    { key: 'feeling', label: '感受', icon: 'heart' as IconName, text: cleanDisplayText(result.feeling) },
    { key: 'guess', label: '推测', icon: 'cloud' as IconName, text: cleanDisplayText(result.interpretation) },
    { key: 'unknown', label: '未知', icon: 'help' as IconName, text: cleanDisplayText(result.unknown) },
    { key: 'summary', label: '小结', icon: 'file' as IconName, text: cleanDisplayText(result.summary), long: true },
  ].filter(card => shouldShowField(card.key, card.text, edited));
  if (!cards.some(card => card.key === 'summary')) cards.push({ key: 'summary', label: '小结', icon: 'file', text: saved ? '已保存，想继续时再回来。' : '先把这件事放在这里，想补充时再继续。', long: true });
  return <div className="result-semantic-list">{cards.map(card => <article key={card.key} className={`semantic-card ${card.key}` + (card.long ? ' long' : '')} aria-label={card.label}><div className="semantic-card-head"><span className="semantic-icon"><Icon name={card.icon} size={18} /></span><span className="semantic-label">{card.label}</span>{card.long && <button className="semantic-expand" aria-label={expanded ? '收起小结' : '展开小结'} aria-expanded={expanded} onClick={() => setExpanded(v => !v)}><Icon name={expanded ? 'down' : 'right'} size={16} /></button>}<button className="semantic-edit-button" aria-label={`编辑${card.label}`} onClick={onEditResult}><Icon name="pen" size={16} /></button></div><p className={card.long && !expanded ? 'clamped' : ''}>{card.text}</p></article>)}</div>;
}

function Summary({ record, onBack, onHome, onAgain, onAction, onUndo, onEditResult }: { record: LucidRecord; onBack: () => void; onHome: () => void; onAgain: () => void; onAction: () => void; onUndo: () => void; onEditResult: () => void }) {
  const [history, setHistory] = useState(false);
  const result = getResult(record);
  const status = record.actionStatus;
  const kind = record.treatment || 'letgo';
  const title = record.decision ? '做个选择' : kind === 'action' ? '做一小步' : kind === 'late' ? '晚点再看' : '先放下';
  return <div className="screen"><StatusBar /><Header title="本次小结" onBack={onBack} /><div className="scroll-area summary"><div className="summary-status"><span className={'mini-tag ' + (status === 'done' ? 'success' : status === 'cancelled' ? 'muted' : '')}>{status === 'done' ? '行动已完成' : status === 'cancelled' ? '行动已取消' : record.status === 'settled' ? '已收束' : '整理中'}</span><span>{new Date(record.updatedAt).toLocaleDateString('zh-CN')}</span></div><h2 className="summary-title">{title}</h2><ResultCards result={result} onEditResult={onEditResult} edited={record.resultEdited === true} saved={record.status === 'settled'} />{record.decision && <div className="action-card decision-summary-card"><div className="action-card-head"><span>我的选择</span><span className="action-state">{safeDecisionSourceLabel(record.decision.sourceLabel)}</span></div><p>{record.decision.selected}</p><small>{record.decision.options.length} 个候选 · 仅记录倾向，未创建待办</small></div>}{kind === 'action' && <div className={'action-card ' + status}><div className="action-card-head"><span>下一步</span><span className="action-state">{status === 'done' ? '已完成' : status === 'cancelled' ? '已取消' : '待行动'}</span></div><p>{record.actionText || '待补充行动'}</p>{status === 'pending' && <button className="action-do" onClick={onAction}>处理行动 <Icon name="right" size={15} /></button>}{status !== 'pending' && <button className="undo-inline" onClick={onUndo}><Icon name="rotate" size={14} />撤销/重新开启</button>}</div>}{kind === 'late' && record.actionText && <div className="action-card"><div className="action-card-head"><span>待确认信息</span></div><p>{record.actionText}</p></div>}<button className="history-row" onClick={() => setHistory(!history)}><span><Icon name="file" size={18} />原文与澄清</span><Icon name={history ? 'down' : 'right'} size={17} /></button>{history && <div className="history-panel source-panel"><p>原文：{record.originalText}</p>{record.rounds.map((r, i) => <div className="round-item" key={i}><small>之前</small><p>{r.question}</p><p>{r.skipped ? '先跳过' : r.answer}</p></div>)}<small>原文与澄清</small></div>}<div className="bottom-area"><Primary onClick={onHome}>完成</Primary><button className="text-button" onClick={onAgain}>再次澄清</button></div></div></div>;
}

function CloudReview({ record, onBack, onEditResult, onContinue }: { record: LucidRecord; onBack: () => void; onEditResult: () => void; onContinue: () => void }) {
  const result = getResult(record);
  const sourceLabel = record.fragments.some(f => f.source === 'cloud') ? '整理结果' : '基础整理';
  return <div className="screen"><StatusBar /><Header title="确认这次整理" onBack={onBack} /><div className="scroll-area summary"><div className="summary-status"><span className="mini-tag success">{sourceLabel}</span></div><ResultCards result={result} onEditResult={onEditResult} edited={record.resultEdited === true} saved={record.status === 'settled'} /><div className="bottom-area"><Primary onClick={onContinue}>确认并收尾</Primary><button className="text-button" onClick={onBack}>返回分一分</button></div></div></div>;
}

const REVIEW_FILTERS = ['全部', '待行动', '晚点再看', '已放下'];
function Review({ records, query, setQuery, filter, onSelectFilter, onOpen, onNav, initialScroll }: { records: LucidRecord[]; query: string; setQuery: (v: string) => void; filter: string; onSelectFilter: (v: string) => void; onOpen: (id: string) => void; onNav: (s: Screen) => void; initialScroll?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => { if (ref.current && initialScroll) ref.current.scrollTop = initialScroll; }, [initialScroll]);
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || btnRef.current?.contains(target)) return;
      setMenuOpen(false);
    };
    const menu = menuRef.current;
    const onFocusOut = (event: FocusEvent) => {
      const next = event.relatedTarget as Node | null;
      if (next && (menu?.contains(next) || btnRef.current?.contains(next))) return;
      setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    menu?.addEventListener('focusout', onFocusOut);
    const items = menu?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]');
    const current = Array.from(items || []).find(b => b.getAttribute('aria-checked') === 'true') || items?.[0];
    current?.focus();
    return () => { document.removeEventListener('pointerdown', onDown); menu?.removeEventListener('focusout', onFocusOut); };
  }, [menuOpen]);
  const onMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); setMenuOpen(false); btnRef.current?.focus(); return; }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') || []);
    if (!items.length) return;
    event.preventDefault();
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'ArrowDown' ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
    items[next].focus();
  };
  const closeMenu = () => { setMenuOpen(false); btnRef.current?.focus(); };
  const shown = records.filter(r => statusFilter(r, filter) && (searchableText(r).includes(query) || tagFor(r).includes(query)));
  const filterButton = <div className="filter-anchor"><button ref={btnRef} className="icon-button filter-icon-button" aria-label={`筛选：${filter}`} aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(v => !v)}><Icon name="list" size={20} />{filter !== '全部' && <span className="filter-dot" />}</button>{menuOpen && <div ref={menuRef} className="filter-popover" role="menu" aria-label="筛选记录" onKeyDown={onMenuKeyDown}>{REVIEW_FILTERS.map(f => <button key={f} role="menuitemradio" aria-checked={filter === f} className={'filter-menu-row' + (filter === f ? ' selected' : '')} onClick={() => { onSelectFilter(f); closeMenu(); }}><span>{f}</span>{filter === f && <Icon name="check" size={16} />}</button>)}</div>}</div>;
  return <div className="screen"><StatusBar /><Header title="回看" right={filterButton} /><div className="scroll-area review" ref={ref}><div className="search-box"><Icon name="search" size={18} /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索记录" />{query && <button className="icon-button tiny" onClick={() => setQuery('')} aria-label="清空搜索"><Icon name="x" size={15} /></button>}</div><div className="record-list">{!records.length ? <div className="empty-state"><span className="empty-icon"><Icon name="file" size={25} /></span><h3>还没有记录</h3><p>先去「当下」写一条，或从草稿继续。</p></div> : shown.length ? shown.map(r => <button className="record-card" key={r.id} onClick={() => onOpen(r.id)}><div className="record-head"><span className={'mini-tag ' + (tagFor(r) === '草稿' ? 'saffron' : tagFor(r) === '整理中' ? 'success' : 'linen')}>{tagFor(r)}</span><span>{new Date(r.updatedAt).toLocaleDateString('zh-CN')}</span></div><p>{query ? highlight(getSnippet(r, query), query) : getSnippet(r, '')}</p></button>) : <div className="empty-state"><span className="empty-icon"><Icon name="search" size={25} /></span><h3>{query ? '没有找到记录' : '当前筛选没有记录'}</h3><p>{query ? '换个关键词，或清空搜索再看看。' : '换个筛选条件试试。'}</p></div>}</div></div><BottomNav active="review" onNav={onNav} /></div>;
}
function highlight(text: string, query: string) { if (!query) return text; const i = text.toLowerCase().indexOf(query.toLowerCase()); if (i < 0) return text; return <>{text.slice(0, i)}<mark>{text.slice(i, i + query.length)}</mark>{text.slice(i + query.length)}</>; }

function Account({ onPlus, onAppearance, onNav }: { onPlus: () => void; onAppearance: () => void; onNav: (s: Screen) => void }) { return <div className="screen"><StatusBar /><Header title="账户" /><div className="scroll-area account"><div className="account-heading"><h1>账户</h1><span className="mini-tag linen">免费用户</span></div><div className="info-card"><div className="card-label">当前权益</div><div className="usage-line"><span>AI 澄清</span><strong>首次共 8 次</strong></div><div className="usage-line"><span>深度回顾</span><strong>1 次体验</strong></div><small>手动整理、查看自己的记录与导出不限次数</small></div><div className="plus-promo"><div className="promo-head"><span className="plus-mark">Plus</span><span>让每次整理，接得上过去的自己。</span></div><ul className="check-list"><li>60 次 AI 澄清 / 会员月</li><li>4 次深度回顾 / 会员月</li><li>历史关联与个人应对卡</li><li>手动整理、历史查看不限</li></ul><Primary onClick={onPlus}>查看 Plus 权益</Primary><small className="muted-note">价格与续费方式以实际方案为准</small></div><button className="setting-row" onClick={onAppearance}><span><Icon name="sun" size={19} />外观</span><span className="setting-value">跟随系统 <Icon name="right" size={16} /></span></button></div><BottomNav active="account" onNav={onNav} /></div>; }

function Plus({ onBack, cycle, setCycle, onBuy }: { onBack: () => void; cycle: 'month' | 'year'; setCycle: (v: 'month' | 'year') => void; onBuy: () => void }) { const month = cycle === 'month'; return <div className="screen"><StatusBar /><Header title="Plus" onBack={onBack} /><div className="scroll-area plus"><h1 className="plus-title">Plus</h1><p className="plus-tagline">让每次整理，接得上过去的自己。</p><div className="billing-toggle"><button className={month ? 'active' : ''} onClick={() => setCycle('month')}>月付</button><button className={!month ? 'active' : ''} onClick={() => setCycle('year')}>年付</button></div><div className="price-card"><div className="price-kicker">{month ? '按月订阅' : '年付方案'}</div><div className="price-big">¥{month ? '15' : '128'}<small> / {month ? '月' : '年'}</small></div><p>{month ? '价格待确认 · 按月续订' : '一次收取全年费用 · 价格待确认'}</p></div><div className="benefit-card"><div className="card-label">Plus 包含</div><ul className="check-list"><li>60 次 AI 澄清 / 会员月</li><li>4 次深度回顾 / 会员月</li><li>历史关联与个人应对卡</li><li>手动整理、历史查看不限</li></ul></div><div className="terms-line"><button>订阅协议</button><button>续费说明</button></div><div className="bottom-area"><Primary onClick={onBuy}>确认开通（演示）</Primary><button className="text-button">暂时不用</button></div></div></div>; }

function VoiceSheet({ state, transcript, onClose, onFinish, onStop, onRetry }: { state: VoiceState; transcript: string; onClose: () => void; onFinish: () => void; onStop: () => void; onRetry: () => void }) {
  const title = state === 'permission' ? '需要麦克风权限' : state === 'unsupported' ? '浏览器不支持语音转写' : state === 'error' ? '这次没听清' : state === 'transcribing' ? '正在转写…' : state === 'complete' ? '已听写完成' : '正在听你说';
  const copy = state === 'permission' ? '允许麦克风后，就可以直接把话说出来。' : state === 'unsupported' ? '当前浏览器没有可用的语音识别接口，请直接打字；原文仍然可以编辑。' : state === 'error' ? '网络或识别没有成功，你可以重试，原文字不会丢失。' : state === 'transcribing' ? '正在把语音整理成文字，请稍等。' : state === 'complete' ? `“${transcript}”` : '说完后，可以转成文字，再继续编辑。';
  return <Sheet open onClose={onClose}><div className="sheet-heading"><h3>{title}</h3><button className="icon-button tiny" onClick={onClose}><Icon name="x" size={18} /></button></div><div className={'voice-orb ' + state}><div className="orb-core"><Icon name={state === 'permission' ? 'ban' : state === 'error' || state === 'unsupported' ? 'rotate' : 'mic'} size={31} /></div></div><p className="voice-copy">{copy}</p>{state === 'complete' ? <Primary onClick={onFinish}>插入到输入框</Primary> : state === 'permission' ? <Primary onClick={onRetry}>重新授权</Primary> : state === 'unsupported' ? <Primary onClick={onClose}>改用键盘</Primary> : state === 'error' ? <Primary onClick={onRetry}>重新录音</Primary> : <Primary onClick={onStop}>{state === 'recording' ? '结束录音' : '取消'}</Primary>}<div className="sheet-links"><button onClick={onClose}>取消</button></div></Sheet>;
}

function Examples({ onClose }: { onClose: () => void }) { const ex = [{ t: '发生的事', b: '两小时没收到回复。', c: typeMeta.fact }, { t: '我的感受', b: '不安、失落。', c: typeMeta.feeling }, { t: '我的推测', b: '我猜对方觉得我烦。', c: typeMeta.guess }, { t: '我能做的', b: '先把手头这件事做完，晚点再看手机。', c: typeMeta.action }]; return <><div className="sheet-heading"><h3>例子</h3><button className="icon-button tiny" onClick={onClose}><Icon name="x" size={18} /></button></div><p className="muted-note">同一句话可以拆成不同层次，不必一次选得很准。</p><div className="examples-list">{ex.map(e => <div className="example-row" key={e.t}><span className="type-icon small" style={{ background: e.c.soft, color: e.c.color }}><Icon name={e.c.icon} size={17} /></span><div><strong>{e.t}</strong><p>{e.b}</p></div></div>)}</div></>; }

function CloudConfirm({ config, text, question, reply, phase, confirmed, setConfirmed, state, error, checking, onRecheck, onClose, onSend }: { config: CloudConfig; text: string; question: string; reply: string; phase: 'initial' | 'followup'; confirmed: boolean; setConfirmed: (v: boolean) => void; state: 'idle' | 'sending' | 'done' | 'error'; error: string; checking: boolean; onRecheck: () => void; onClose: () => void; onSend: () => void }) {
  return <><div className="sheet-heading"><h3>{phase === 'initial' ? '帮我分开看' : '确认发送这次补答'}</h3><button className="icon-button tiny" onClick={onClose}><Icon name="x" size={18} /></button></div><p className="muted-note">{phase === 'initial' ? '确认后会发送本次原文。' : '确认后会发送本次原文和补答。'}</p><div className="cloud-preview"><small>本次原文</small><p>{text}</p>{phase === 'followup' && <><small className="cloud-sub-label">需要确认的问题</small><p>{question}</p><small className="cloud-sub-label">你的补答</small><p>{reply || '（这次先跳过补答）'}</p></>}</div>{config.configured ? <label className="cloud-confirm"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />我确认发送本次原文</label> : checking ? <p className="muted-note">正在准备…</p> : <div className="cloud-warning">暂时无法发送，可以改用手动整理。<button className="text-button" onClick={onRecheck}>再试一次</button></div>}{error && <div className="cloud-error">{error}</div>}<div className="cloud-buttons"><button className="secondary-button" onClick={onClose}>取消 / 手动整理</button><Primary disabled={!config.configured || !confirmed || state === 'sending' || (phase === 'followup' && !reply.trim())} onClick={onSend}>{state === 'sending' ? '正在整理…' : '确认发送'}</Primary></div></>;
}

function FragmentsSheet({ fragments, setFragments, onClose, onConfirm }: { fragments: Fragment[]; setFragments: (f: Fragment[]) => void; onClose: () => void; onConfirm: () => void }) {
  const cycle = (id: string) => { const order: TypeKey[] = ['fact', 'feeling', 'guess', 'action']; setFragments(fragments.map(f => f.id === id ? { ...f, type: order[(order.indexOf(f.type) + 1) % 4] } : f)); };
  return <><div className="sheet-heading"><h3>分开看看</h3><button className="icon-button tiny" onClick={onClose}><Icon name="x" size={18} /></button></div><p className="muted-note">这些是从原文里找到的片段，只作建议；点类型可以改。</p><div className="fragments-list">{fragments.length ? fragments.map(f => <button className="fragment-row" key={f.id} onClick={() => cycle(f.id)}><span>{f.text}</span><small style={{ color: typeMeta[f.type].color }}>{typeMeta[f.type].label}</small></button>) : <p className="muted-note">当前原文没有可拆的片段，可以直接整体选择类型。</p>}</div><div className="sheet-links"><button onClick={() => { setFragments([]); onClose(); }}>暂不拆分</button><button onClick={onConfirm}>这样分可以</button></div></>;
}

function ActionSheet({ record, onClose, onDone, onCancel }: { record: LucidRecord; onClose: () => void; onDone: () => void; onCancel: () => void }) { return <><div className="sheet-heading"><h3>处理行动</h3><button className="icon-button tiny" onClick={onClose}><Icon name="x" size={18} /></button></div><div className="action-sheet-card"><span className="mini-tag">待行动</span><p>{record.actionText || '待补充行动'}</p><small>来自本次整理 · 行动</small></div><div className="action-sheet-buttons"><Primary onClick={onDone}><Icon name="check" size={18} />标记已完成</Primary><button className="secondary-button" onClick={onCancel}><Icon name="ban" size={18} />取消这次行动</button></div></>; }
function Appearance({ mode, setMode, onClose }: { mode: ThemeMode; setMode: (m: ThemeMode) => void; onClose: () => void }) { const opts = [{ key: 'system' as ThemeMode, icon: 'monitor' as IconName, title: '跟随系统', desc: '按设备外观自动切换' }, { key: 'light' as ThemeMode, icon: 'sun' as IconName, title: '浅色', desc: '暖白纸面与松绿' }, { key: 'dark' as ThemeMode, icon: 'moon' as IconName, title: '深色', desc: '弱光环境下更柔和' }]; return <><div className="sheet-heading"><h3>外观</h3><button className="icon-button tiny" onClick={onClose}><Icon name="x" size={18} /></button></div><p className="muted-note">切换只改变外观，不丢失当前编辑与位置。</p><div className="appearance-list">{opts.map(o => <button key={o.key} className={'appearance-row ' + (mode === o.key ? 'selected' : '')} onClick={() => setMode(o.key)}><span className="appearance-icon"><Icon name={o.icon} size={20} /></span><span><strong>{o.title}</strong><small>{o.desc}</small></span><span className="radio-dot">{mode === o.key && <Icon name="check" size={13} stroke="#fff" />}</span></button>)}</div></>; }
function ResultEditor({ record, onClose, onSave }: { record: LucidRecord; onClose: () => void; onSave: (result: { known: string; interpretation: string; unknown: string; feeling: string }) => void }) {
  const [value, setValue] = useState(getResult(record));
  const fields: { key: keyof typeof value; label: string }[] = [{ key: 'known', label: '目前知道的' }, { key: 'interpretation', label: '我的解释' }, { key: 'unknown', label: '还不确定的' }, { key: 'feeling', label: '我的感受' }, { key: 'summary', label: '小结' }];
  return <><div className="sheet-heading"><h3>编辑本次结果</h3><button className="icon-button tiny" onClick={onClose}><Icon name="x" size={18} /></button></div><p className="muted-note">只会更新这次结果，不改动原文和历史记录。</p><div className="result-editor">{fields.map(f => <label key={f.key}><span>{f.label}</span><textarea value={value[f.key]} onChange={e => setValue(v => ({ ...v, [f.key]: e.target.value }))} placeholder="留空则不展示" /></label>)}</div><Primary onClick={() => onSave(value)}>保存结果</Primary></>;
}

 function Purchase({ state, onClose, onRetry, onDone }: { state: 'pending' | 'success' | 'failed'; onClose: () => void; onRetry: () => void; onDone: () => void }) {
  return <div className="purchase-sheet">{state === 'pending' ? <><div className="purchase-icon pending"><span className="spinner large" /></div><h3>正在确认订阅…</h3><p>请保持页面打开。确认成功后，Plus 权益才会生效；不会自动扣次或生成报告。</p><Primary disabled>确认中</Primary></> : state === 'success' ? <><div className="purchase-icon success"><Icon name="check" size={28} /></div><h3>Plus 已开通</h3><p>演示状态：权益已生效，未开始扣次或生成报告。</p><Primary onClick={onDone}>回到账户</Primary></> : <><div className="purchase-icon failed"><Icon name="ban" size={26} /></div><h3>支付没有完成</h3><p>可以重试，当前草稿和输入内容都还在。</p><Primary onClick={onRetry}>重新尝试</Primary></>}</div>; }

export default function App() {
  const params = new URLSearchParams(window.location.search);
  const urlScreen = params.get('screen') as Screen | null;
  const initialScreen = urlScreen && screenList.some(s => s.key === urlScreen) ? urlScreen : 'home';
  const [{ records: initialRecords, error: initialStorageError }] = useState(() => loadRecords());
  const [records, setRecords] = useState<LucidRecord[]>(initialRecords);
  const recordsRef = useRef(records);
  const [storageError, setStorageError] = useState<string | null>(initialStorageError);
  const [screen, setScreen] = useState<Screen>(initialScreen);
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    const fromUrl = params.get('theme') as ThemeMode | null;
    if (fromUrl === 'dark' || fromUrl === 'light' || fromUrl === 'system') return fromUrl;
    try { const stored = localStorage.getItem('lucid-theme'); if (stored === 'dark' || stored === 'light' || stored === 'system') return stored; } catch { /* storage may be unavailable */ }
    return 'system';
  });
  const [resolved, setResolved] = useState<'light' | 'dark'>('light');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [inputText, setInputText] = useState('');
  const [saveStatus, setSaveStatus] = useState<SaveState>('saved');
  const [selectedType, setSelectedType] = useState<TypeKey | null>(null);
  const [clarifyAnswer, setClarifyAnswer] = useState('');
  const [history, setHistory] = useState(false);
  const [choice, setChoice] = useState<SummaryKind | null>(null);
  const [basisChoice, setBasisChoice] = useState<'clear' | 'some' | 'unclear' | null>(null);
  const [actionText, setActionText] = useState('');
  const [keyboard, setKeyboard] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('全部');
  const [reviewScroll, setReviewScroll] = useState(0);
  const [fromReview, setFromReview] = useState(false);
  const fromReviewRef = useRef(false);
  const [sheet, setSheet] = useState<'examples' | 'appearance' | 'action' | 'purchase' | 'fragments' | 'result' | 'cloud' | null>(null);
  const [fragments, setFragments] = useState<Fragment[]>([]);
  const [activeFragmentId, setActiveFragmentId] = useState('');
  const [voice, setVoice] = useState<VoiceState | null>(null);
  const [voiceTranscript, setVoiceTranscript] = useState('');
  const [pay, setPay] = useState<'pending' | 'success' | 'failed'>('pending');
  const [cloudConfig, setCloudConfig] = useState<CloudConfig>(() => emptyCloudConfig());
  const [cloudAvailability, setCloudAvailability] = useState<'checking' | 'ready' | 'unavailable'>('checking');
  const cloudLoading = cloudAvailability === 'checking';
  const [cloudStatus, setCloudStatus] = useState<'idle' | 'sending' | 'done' | 'error'>('idle');
  const [cloudError, setCloudError] = useState('');
  const [cloudConfirmed, setCloudConfirmed] = useState(false);
  const [cloudDraft, setCloudDraft] = useState<{ phase: 'initial' | 'followup'; question: string; reply: string }>({ phase: 'initial', question: '', reply: '' });
  const [cloudResult, setCloudResult] = useState<CloudResult | null>(null);
  const [cloudQuestion, setCloudQuestion] = useState('');
  const [cloudRoundId, setCloudRoundId] = useState('');
  const [cloudRequestID, setCloudRequestID] = useState('');
  const [cloudReviewBack, setCloudReviewBack] = useState(false);
  const [decisionOriginal, setDecisionOriginal] = useState('');
  const [decisionOptions, setDecisionOptions] = useState<DecisionChoice[]>([]);
  const [decisionSelectedId, setDecisionSelectedId] = useState('');
  const [decisionLoading, setDecisionLoading] = useState(false);
  const [decisionError, setDecisionError] = useState('');
  const [decisionSourceLabel, setDecisionSourceLabel] = useState('');
  const cloudAbort = useRef<AbortController | null>(null);
  const activeIdRef = useRef<string | null>(activeId);
  const inputTextRef = useRef(inputText);
  const cloudConfigRef = useRef<CloudConfig>(cloudConfig);
  const cloudAttemptRef = useRef<{ generation: number; recordId: string; original: string; revision: number; roundId: string; requestID: string; phase: 'initial' | 'followup'; question: string; reply: string; configKey: string; controller: AbortController; cancelled: boolean; timedOut: boolean } | null>(null);
  const cloudGenerationRef = useRef(0);
  const cloudProbeRef = useRef<{ generation: number; controller: AbortController; promise: Promise<boolean> } | null>(null);
  const cloudProbeGenerationRef = useRef(0);
  const cloudProbeStartedAtRef = useRef(0);
  const decisionAbortRef = useRef<AbortController | null>(null);
  const decisionGenerationRef = useRef(0);
  const screenRef = useRef<Screen>('home');
  const inputOpRef = useRef(0);
  const decisionOptionsRef = useRef<DecisionChoice[]>([]);
  const [analyzing, setAnalyzing] = useState(false);
  const [toast, setToast] = useState<{ text: string; undo?: boolean } | null>(null);
  const [cycle, setCycle] = useState<'month' | 'year'>('month');
  const saveTimer = useRef<number | null>(null);
  const writeTimer = useRef<number | null>(null);
  const burstOpen = useRef(false);
  const dirtyRef = useRef(false);
  const voiceSession = useRef<{ id: string; recordId: string | null; insertAt: number; cancelled: boolean; inserted: boolean; recognition?: any } | null>(null);

  useEffect(() => { recordsRef.current = records; }, [records]);
  useEffect(() => { activeIdRef.current = activeId; }, [activeId]);
  useEffect(() => { screenRef.current = screen; }, [screen]);
  useEffect(() => { inputTextRef.current = inputText; }, [inputText]);
  useEffect(() => { cloudConfigRef.current = cloudConfig; }, [cloudConfig]);
  useEffect(() => { decisionOptionsRef.current = decisionOptions; }, [decisionOptions]);
  useEffect(() => {
    void checkCloudAvailability();
    return () => {
      cloudProbeGenerationRef.current += 1;
      cloudProbeStartedAtRef.current = 0;
      const probe = cloudProbeRef.current;
      if (probe) { try { probe.controller.abort(); } catch {} cloudProbeRef.current = null; }
    };
  }, []);
  useEffect(() => { const mq = window.matchMedia('(prefers-color-scheme: dark)'); const sync = () => setResolved(themeMode === 'system' ? (mq.matches ? 'dark' : 'light') : themeMode); sync(); mq.addEventListener?.('change', sync); return () => mq.removeEventListener?.('change', sync); }, [themeMode]);
  useEffect(() => { document.documentElement.dataset.theme = resolved; try { localStorage.setItem('lucid-theme', themeMode); } catch { /* theme storage is optional */ } }, [resolved, themeMode]);
  useEffect(() => {
    const flush = () => { if (saveTimer.current) { window.clearTimeout(saveTimer.current); saveTimer.current = null; } flushWriteNow(); };
    const onHide = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    document.addEventListener('visibilitychange', onHide);
    return () => { window.removeEventListener('pagehide', flush); window.removeEventListener('beforeunload', flush); document.removeEventListener('visibilitychange', onHide); };
  }, []);
  useEffect(() => { if (!toast) return; const id = window.setTimeout(() => setToast(null), 2800); return () => clearTimeout(id); }, [toast]);
  useEffect(() => { const rid = params.get('record'); if (!rid) return; const rec = recordsRef.current.find(r => r.id === rid); if (rec) loadRecord(rec, false); /* eslint-disable-next-line */ }, []);
  useEffect(() => { const onPop = () => { inputOpRef.current += 1; invalidateCloudAttempt(); invalidateDecisionAttempt(); const p = new URLSearchParams(window.location.search); const s = p.get('screen') as Screen | null; if (s === 'review' && screenRef.current !== 'review') { setQuery(''); setFilter('全部'); setReviewScroll(0); } if (s && screenList.some(x => x.key === s)) setScreen(s); const rid = p.get('record'); if (rid) { const rec = recordsRef.current.find(r => r.id === rid); if (rec) loadRecord(rec, false); } }; window.addEventListener('popstate', onPop); return () => window.removeEventListener('popstate', onPop); }, []);

  const CLOUD_PROBE_COOLDOWN_MS = 6000;
  function checkCloudAvailability(): Promise<boolean> {
    const inflight = cloudProbeRef.current;
    if (inflight) return inflight.promise;
    if (cloudConfigRef.current.configured) { setCloudAvailability('ready'); return Promise.resolve(true); }
    if (cloudProbeStartedAtRef.current && Date.now() - cloudProbeStartedAtRef.current < CLOUD_PROBE_COOLDOWN_MS) {
      setCloudAvailability('unavailable');
      return Promise.resolve(false);
    }
    const generation = ++cloudProbeGenerationRef.current;
    const controller = new AbortController();
    cloudProbeStartedAtRef.current = Date.now();
    setCloudAvailability('checking');
    const promise = (async () => {
      const probe = await probeCloudConfig(controller.signal);
      if (cloudProbeGenerationRef.current !== generation) return false;
      cloudProbeRef.current = null;
      const next = probe.ok ? probe.config : emptyCloudConfig();
      cloudConfigRef.current = next;
      setCloudConfig(next);
      const ready = probe.ok && next.configured;
      setCloudAvailability(ready ? 'ready' : 'unavailable');
      return ready;
    })();
    cloudProbeRef.current = { generation, controller, promise };
    return promise;
  }
  async function ensureCloudReady() { return checkCloudAvailability(); }
  function persist(next: LucidRecord[]) { recordsRef.current = next; dirtyRef.current = true; return flushWriteNow(); }
  function flushRecords(next?: LucidRecord[]) { if (next) { recordsRef.current = next; dirtyRef.current = true; } return flushWriteNow(); }
  function commit(id: string | null, patch: Partial<LucidRecord>, opts: { coalesce?: boolean } = {}) {
    if (!id) return false;
    const next = recordsRef.current.map(r => r.id === id ? { ...r, ...patch, updatedAt: Date.now() } : r);
    recordsRef.current = next; setRecords(next); dirtyRef.current = true;
    if (opts.coalesce) { noteEditWrite(); return true; }
    return persist(next);
  }
  function flushWriteNow(): boolean {
    if (writeTimer.current) { window.clearTimeout(writeTimer.current); writeTimer.current = null; }
    burstOpen.current = false;
    if (!dirtyRef.current) { setStorageError(null); return true; }
    const ok = writeRecords(recordsRef.current);
    if (ok) { dirtyRef.current = false; setStorageError(null); } else { setStorageError('本地保存失败；原文仍保留在当前页面，可以重试。'); setSaveStatus('failed'); }
    return ok;
  }
  function noteEditWrite() {
    if (!burstOpen.current) { burstOpen.current = true; flushWriteNow(); burstOpen.current = true; return; }
    if (writeTimer.current) return;
    writeTimer.current = window.setTimeout(() => { writeTimer.current = null; flushWriteNow(); }, 260);
  }
  function finalizeEditSave(id: string) {
    const mark = (state: SaveState) => { const next = recordsRef.current.map(r => r.id === id ? { ...r, saveStatus: state } : r); recordsRef.current = next; setRecords(next); dirtyRef.current = true; };
    mark('saved');
    const ok = flushWriteNow();
    if (activeIdRef.current !== id) return;
    setSaveStatus(ok ? 'saved' : 'failed');
    if (!ok) mark('failed');
  }
  function invalidateCloudAttempt() { cloudGenerationRef.current += 1; const attempt = cloudAttemptRef.current; if (attempt) { attempt.cancelled = true; try { attempt.controller.abort(); } catch {} if (cloudAbort.current === attempt.controller) cloudAbort.current = null; } cloudAttemptRef.current = null; }
  function invalidateDecisionAttempt() { decisionGenerationRef.current += 1; const controller = decisionAbortRef.current; if (controller) { try { controller.abort(); } catch {} } decisionAbortRef.current = null; setDecisionLoading(false); }
  function isCurrentAttempt(attempt: NonNullable<typeof cloudAttemptRef.current>) {
    if (cloudAttemptRef.current !== attempt || attempt.cancelled) return false;
    if (attempt.controller.signal.aborted && !attempt.timedOut) return false;
    if (activeIdRef.current !== attempt.recordId || inputTextRef.current !== attempt.original) return false;
    const rec = recordsRef.current.find(r => r.id === attempt.recordId);
    if (!rec || (rec.version || 0) !== attempt.revision) return false;
    if (rec.cloudRequestID && rec.cloudRequestID !== attempt.requestID) return false;
    if (rec.cloudRoundID && rec.cloudRoundID !== attempt.roundId) return false;
    const cfg = cloudConfigRef.current;
    const key = [cfg.endpoint, cfg.service, cfg.model, cfg.backendAddress, cfg.configured].join('|');
    return key === attempt.configKey;
  }
  function settlePendingWrites() { if (saveTimer.current) { window.clearTimeout(saveTimer.current); saveTimer.current = null; } return flushWriteNow(); }
  function ensureActive(text = inputText) { if (activeId) return activeId; if (!text.trim()) return null; const rec = createRecord(text); const next = [...recordsRef.current, rec]; recordsRef.current = next; setRecords(next); setActiveId(rec.id); activeIdRef.current = rec.id; dirtyRef.current = true; return rec.id; }
  function loadRecord(rec: LucidRecord, navigate = true) { settlePendingWrites(); inputOpRef.current += 1; invalidateCloudAttempt(); invalidateDecisionAttempt(); setSheet(null); setActiveId(rec.id); activeIdRef.current = rec.id; setInputText(rec.originalText); inputTextRef.current = rec.originalText; setSelectedType(rec.category); setFragments(rec.fragments || []); setActiveFragmentId(rec.fragments?.[0]?.id || ''); setClarifyAnswer(rec.rounds[rec.rounds.length - 1]?.answer || ''); setHistory(false); setChoice(rec.treatment); setBasisChoice(rec.basis as 'clear' | 'some' | 'unclear' | null); setActionText(rec.actionText); setCloudQuestion(rec.cloudQuestion || ''); setCloudRoundId(rec.cloudRoundID || ''); setCloudRequestID(rec.cloudRequestID || ''); setCloudResult(null); setCloudReviewBack(rec.step === 'cloudReview'); setDecisionOptions([]); setDecisionSelectedId(''); const loadedDecisionOptions = (rec.decision?.options || []).map((o, index) => ({ ...o, id: o.id || `legacy-${index}` })); const loadedSelected = loadedDecisionOptions.find(o => o.id === rec.decision?.selectedId) || loadedDecisionOptions.find(o => o.text === rec.decision?.selected); setDecisionOptions(loadedDecisionOptions); decisionOptionsRef.current = loadedDecisionOptions; setDecisionSelectedId(loadedSelected?.id || ''); setDecisionOriginal(rec.originalText); setSaveStatus(rec.saveStatus); setScreen(rec.status === 'settled' || rec.step === 'summary' ? 'summary' : rec.step); if (navigate) pushScreen(rec.status === 'settled' || rec.step === 'summary' ? 'summary' : rec.step, rec.id); }
  function pushScreen(next: Screen, recordId: string | null = activeId) { const url = new URL(window.location.href); url.searchParams.set('screen', next); if (recordId && next !== 'home' && next !== 'review') url.searchParams.set('record', recordId); else url.searchParams.delete('record'); window.history.pushState({ screen: next, recordId }, '', url); setScreen(next); }
  function go(next: Screen, recordId: string | null = activeId) { settlePendingWrites(); inputOpRef.current += 1; if (next === 'review' && screenRef.current !== 'review') { setQuery(''); setFilter('全部'); setReviewScroll(0); } invalidateCloudAttempt(); invalidateDecisionAttempt(); setKeyboard(false); setSheet(null); setVoice(null); setScreen(next); pushScreen(next, recordId); }
  function setText(v: string) {
    inputOpRef.current += 1;
    invalidateCloudAttempt();
    invalidateDecisionAttempt();
    if (v.trim()) primeService();
    const changed = v !== inputText;
    setInputText(v); inputTextRef.current = v;
    const id = activeIdRef.current || (v.trim() ? ensureActive(v) : null);
    if (changed && activeIdRef.current) { setCloudQuestion(''); setCloudRoundId(''); setCloudRequestID(''); setCloudResult(null); setCloudReviewBack(false); }
    if (id) {
      const current = recordsRef.current.find(r => r.id === id);
      const patch: Partial<LucidRecord> = { originalText: v, cloudQuestion: '', cloudRoundID: '', cloudRequestID: '', status: 'draft', step: 'input' };
      if (changed) {
        patch.version = (current?.version || 1) + 1;
        patch.result = emptyResult();
        patch.suggestedAction = '';
        patch.fragments = [];
        patch.category = null;
        patch.categoryConfirmed = false;
        patch.treatment = null;
        patch.actionStatus = 'none';
        patch.basis = null;
        patch.basisByFragment = {};
      }
      setSaveStatus('saving'); commit(id, patch, { coalesce: true });
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => { saveTimer.current = null; finalizeEditSave(id); }, 360);
    }
  }
  function retrySave() { if (activeId) { const ok = persist(recordsRef.current); setSaveStatus(ok ? 'saved' : 'failed'); if (ok) setToast({ text: '已重新保存' }); } }
  function updateFragments(next: Fragment[]) { invalidateCloudAttempt(); setFragments(next); if (activeIdRef.current) { const rec = recordsRef.current.find(r => r.id === activeIdRef.current); commit(activeIdRef.current, { fragments: next, category: next[0]?.type || rec?.category || null, categoryConfirmed: true, status: 'organizing', step: 'classify' }); } }
  function openNew(kind: 'text' | 'voice') { const current = activeId ? recordsRef.current.find(r => r.id === activeId) : null; if (current && current.status !== 'settled' && inputText.trim()) commit(activeId, { originalText: inputText, status: 'draft', step: 'input', saveStatus: 'saved' }); setActiveId(null); activeIdRef.current = null; setInputText(''); inputTextRef.current = ''; setSelectedType(null); setClarifyAnswer(''); setChoice(null); setActionText(''); setSaveStatus('saved'); setCloudQuestion(''); setCloudRoundId(''); setCloudRequestID(''); setCloudResult(null); setCloudReviewBack(false); go('input', null); if (kind === 'voice') window.setTimeout(startVoice, 260); }
  function saveExit() {
    if (inputText.trim()) {
      const id = activeId || ensureActive(inputText);
      const ok = commit(id, { originalText: inputText, status: 'draft', step: 'input', saveStatus: 'saved' });
      if (!ok) { setToast({ text: '没能保存，请再试一次' }); return; }
    }
    setActiveId(null); activeIdRef.current = null; setInputText(''); inputTextRef.current = ''; go('home', null);
  }
  async function organize() { if (isBlank(inputText)) return; const id = activeId || ensureActive(inputText); setAnalyzing(true); try { const result = await localRuleProvider.classify(inputText); await new Promise(r => window.setTimeout(r, 260)); commit(id, { originalText: inputText, fragments: result.fragments, status: 'organizing', step: 'classify', saveStatus: 'saved' }); setFragments(result.fragments); setActiveFragmentId(result.fragments[0]?.id || ''); setKeyboard(false); go('classify', id); } catch { setToast({ text: '分析没有完成，原文仍然保留，可以重试或手动整理。' }); } finally { setAnalyzing(false); } }
  function chooseType(t: TypeKey) { invalidateCloudAttempt(); setSelectedType(t); if (activeId) commit(activeId, { category: t, categoryConfirmed: true, status: 'organizing', step: 'classify' }); }
  function continueClassify() { if (!fragments.length) return; const id = activeId || ensureActive(inputText); const rec = recordsRef.current.find(r => r.id === id); const hasCloudResult = Boolean(rec?.cloudRoundID && !rec.cloudQuestion && rec.fragments?.some(f => f.source === 'cloud')); const hasGuess = fragments.some(f => f.type === 'guess' || f.confirmation === 'uncertain'); const confirmed = fragments.map(f => ({ ...f, confirmed: true, confirmation: 'confirmed' as const })); if (hasCloudResult) { commit(id, { fragments: confirmed, category: confirmed[0]?.type || rec?.category || null, categoryConfirmed: true, status: 'organizing', step: 'cloudReview', saveStatus: 'saved' }); setCloudReviewBack(true); go('cloudReview', id); } else if (hasGuess) { commit(id, { fragments: confirmed, category: confirmed[0]?.type || null, categoryConfirmed: true, status: 'organizing', step: 'clarify', saveStatus: 'saved' }); go('clarify', id); } else { commit(id, { fragments: confirmed, category: confirmed[0]?.type || 'fact', categoryConfirmed: true, status: 'organizing', step: 'settle', treatment: null, actionStatus: 'none', saveStatus: 'saved' }); setCloudReviewBack(false); go('settle', id); } }
  function submitClarify(skip = false) { if (!activeId) return; const rec = recordsRef.current.find(r => r.id === activeId); const q = rec ? clarifyQuestion(rec) : '你主要根据什么这样理解？'; const round = { id: uid('round'), question: q, answer: skip ? '' : clarifyAnswer.trim(), skipped: skip, createdAt: Date.now() }; const rounds = [...(rec?.rounds || []), round]; const impliedBasis: 'clear' | null = !skip && /有明确说明|明确说过|有明确依据/.test(clarifyAnswer) ? 'clear' : null; const guess = (rec?.fragments || []).find(f => f.type === 'guess'); if (impliedBasis) { commit(activeId, { rounds, basis: impliedBasis, basisByFragment: { ...(rec?.basisByFragment || {}), [guess?.id || 'record']: impliedBasis }, status: 'organizing', step: 'settle' }); setClarifyAnswer(''); go('settle', activeId); return; } commit(activeId, { rounds, status: 'organizing', step: 'basis' }); setClarifyAnswer(''); go('basis', activeId); }
  function continueBasis(basis: 'clear' | 'some' | 'unclear') { if (!activeId) return; const rec = recordsRef.current.find(r => r.id === activeId); const guess = (rec?.fragments || []).find(f => f.type === 'guess'); const basisByFragment = { ...(rec?.basisByFragment || {}), [guess?.id || 'record']: basis }; commit(activeId, { basis, basisByFragment, status: 'organizing', step: 'settle' }); go('settle', activeId); }
  function saveLater() { if (!activeId) return; commit(activeId, { status: 'organizing', step: 'settle' }); setActiveId(null); activeIdRef.current = null; setInputText(''); inputTextRef.current = ''; setToast({ text: '已保存，之后可以继续' }); go('home', null); }
  function continueSettle() { if (!choice || !activeId) return; if (choice === 'action' && !actionText.trim()) return; commit(activeId, { treatment: choice, actionText, actionStatus: choice === 'action' ? 'pending' : 'none', status: 'settled', step: 'summary' }); go('summary', activeId); }
  function finishRecord() { if (activeId) commit(activeId, { status: 'settled', step: 'summary' }); setActiveId(null); activeIdRef.current = null; setInputText(''); inputTextRef.current = ''; setCloudReviewBack(false); fromReviewRef.current = false; setFromReview(false); setToast({ text: '本次整理已收束' }); go('home', null); }
  function updateAction(status: 'pending' | 'done' | 'cancelled') { if (activeId) commit(activeId, { actionStatus: status }); }
  function openFromReview(id: string) { const scroller = document.querySelector<HTMLElement>('.scroll-area.review'); setReviewScroll(scroller?.scrollTop || 0); const rec = recordsRef.current.find(r => r.id === id); if (rec) { fromReviewRef.current = true; setFromReview(true); loadRecord(rec, false); const next = rec.status === 'settled' || rec.step === 'summary' ? 'summary' : rec.step; pushScreen(next, rec.id); } }
  function againClarify() { setBasisChoice(null); setCloudQuestion(''); setCloudRoundId(''); setCloudRequestID(''); setCloudResult(null); setCloudReviewBack(false); setChoice(null); if (activeId) commit(activeId, { status: 'organizing', step: 'classify', basis: null, cloudQuestion: '', cloudRoundID: '', cloudRequestID: '', treatment: null, actionStatus: 'none' }); setClarifyAnswer(''); setHistory(false); go('classify', activeId); }
  function backFromSummary() { const backTo = fromReviewRef.current ? 'review' : 'settle'; fromReviewRef.current = false; setFromReview(false); go(backTo, backTo === 'settle' ? activeId : null); }
  function startVoice() {
    if (voiceSession.current) { voiceSession.current.cancelled = true; try { voiceSession.current.recognition?.abort?.(); } catch {} }
    const input = document.querySelector<HTMLTextAreaElement>('.editor-card textarea'); const insertAt = input?.selectionStart ?? inputText.length; const id = activeId || (inputText.trim() ? ensureActive(inputText) : null);
    const session = { id: uid('voice'), recordId: id, insertAt, cancelled: false, inserted: false, finalized: false, recognition: null as any }; voiceSession.current = session; setVoiceTranscript('');
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) { setVoice('unsupported'); return; }
    try { const rec = new SR(); rec.lang = 'zh-CN'; rec.interimResults = true; rec.continuous = false; session.recognition = rec; rec.onstart = () => setVoice('recording'); rec.onresult = (event: any) => { let finalText = ''; let interim = ''; for (let i = event.resultIndex; i < event.results.length; i++) { const text = event.results[i][0].transcript; if (event.results[i].isFinal) finalText += text; else interim += text; } if (interim && !finalText) setVoice('transcribing'); if (finalText) { if (session.cancelled) return; session.finalized = true; setVoiceTranscript(finalText); setVoice('complete'); } }; rec.onerror = (e: any) => { if (session.cancelled) return; session.finalized = true; setVoice(e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'permission' : 'error'); }; rec.onend = () => { if (session.cancelled || session.finalized) return; setVoice('error'); }; rec.start(); setVoice('recording'); } catch { setVoice('error'); }
  }
  function stopVoice() { const s = voiceSession.current; if (s?.recognition) { try { s.recognition.stop(); } catch {} } }
  function cancelVoice() { const s = voiceSession.current; if (s) { s.cancelled = true; try { s.recognition?.abort?.(); } catch {} } setVoice(null); }
  function finishVoice() { const s = voiceSession.current; if (!s || !voiceTranscript.trim() || s.inserted) return; if (s.recordId && activeId !== s.recordId) { setVoice(null); setToast({ text: '已切换记录，这次语音结果未写入' }); return; } const text = voiceTranscript.trim(); const current = inputText; const at = Math.min(s.insertAt ?? current.length, current.length); const next = current.slice(0, at) + text + current.slice(at); s.inserted = true; setInputText(next); if (s.recordId) commit(s.recordId, { originalText: next }); else if (next.trim()) { const id = ensureActive(next); if (id) commit(id, { originalText: next }); } setVoice(null); setVoiceTranscript(''); setToast({ text: '语音已插入到输入框' }); }
  function buy() { if (isPublic) { setToast({ text: '当前为公开演示版，支付与订阅暂未接入' }); return; } setPay('pending'); setSheet('purchase'); window.setTimeout(() => setPay('success'), 1400); }
  function cloudErrorText(error: any) {
    if (error instanceof CloudError) {
      if (error.status === 401) return '现在无法发送，请稍后重试或手动整理。';
      if (error.status === 409) return '内容已更新，请重新发送。';
      if (error.status === 429) return '请求有点多，请稍后重试或手动整理。';
      if (error.status === 504) return '这次等待时间有点长，请稍后重试；原文已保留。';
      if (error.status === 503) return '暂时无法发送，可以继续手动整理。';
      return '这次没能发送，原文已保留，可以重试或手动整理。';
    }
    return '现在无法发送；原文已保留，可以重试或手动整理。';
  }
  function applyCloudResponse(recordId: string, response: CloudResult, phase: 'initial' | 'followup', roundId: string, question: string, reply: string) {
    const original = recordsRef.current.find(r => r.id === recordId)?.originalText || inputTextRef.current;
    const rawCloudFragments = partsToFragments(response, original, reply);
    const isLocalDemo = response.provider === 'Local Demo';
    const cloudFragments = rawCloudFragments.map((f, index) => ({ ...f, id: `cloud-${roundId}-${index}`, source: isLocalDemo ? 'local' as const : 'cloud' as const }));
    const rec = recordsRef.current.find(r => r.id === recordId);
    const manualPrior = (rec?.fragments || []).filter(f => f.source === 'manual' || f.confirmation === 'confirmed');
    const cloudKeys = new Set(cloudFragments.map(f => `${f.origin || 'original'}\u0000${f.text}`));
    const manualExtras = manualPrior.filter(f => !cloudKeys.has(`${f.origin || 'original'}\u0000${f.text}`)).slice(0, Math.max(0, 6 - cloudFragments.length));
    const mergedFragments = [...cloudFragments, ...manualExtras];
    const feelings = mergedFragments.filter(f => f.type === 'feeling').map(f => f.text).join('；');
    const existing = rec?.rounds?.find(r => r.id === roundId);
    const nextRound: ClarificationRound = {
      id: roundId,
      question: phase === 'initial' ? (response.result.question || '') : question,
      answer: reply,
      skipped: phase === 'followup' ? !reply : false,
      createdAt: existing?.createdAt || Date.now(),
      phase,
      requestID: response.requestID,
      answered: phase === 'followup' ? Boolean(reply) : !response.result.question,
      initialQuestion: phase === 'initial' ? (response.result.question || '') : (existing?.initialQuestion || question),
      originalRevision: existing?.originalRevision || rec?.version || 1,
      sourceOriginal: existing?.sourceOriginal || original,
    };
    const rounds = existing ? (rec?.rounds || []).map(r => r.id === roundId ? { ...r, ...nextRound } : r) : [...(rec?.rounds || []), nextRound];
    const step: Step = response.result.question ? 'clarify' : 'cloudReview';
    commit(recordId, {
      fragments: mergedFragments,
      result: { known: response.result.known, interpretation: response.result.interpretation, unknown: response.result.unknown, feeling: feelings, summary: response.result.summary },
      suggestedAction: response.result.suggestedAction || '',
      cloudRequestID: response.requestID,
      cloudRoundID: roundId,
      cloudQuestion: response.result.question || '',
      rounds,
      step,
      status: 'organizing',
    });
    setCloudResult(response);
    setCloudQuestion(response.result.question || '');
    setCloudReviewBack(!response.result.question);
    setFragments(mergedFragments);
    setActiveFragmentId(mergedFragments[0]?.id || '');
    if (response.result.question) {
      setToast({ text: '还需要你补充一句，请看一下这个问题' });
      go('clarify', recordId);
    } else {
      go('cloudReview', recordId);
    }
  }
  async function sendCloud() {
    const recordId = activeIdRef.current; if (!recordId || !cloudConfigRef.current.configured) return;
    const rec = recordsRef.current.find(r => r.id === recordId); if (!rec) return;
    const snapshot = rec.originalText; const version = rec.version || 0; const phase = cloudDraft.phase; const question = cloudDraft.question; const reply = cloudDraft.reply; const roundId = rec.cloudRoundID || cloudRoundId || uid('round'); const requestId = rec.cloudRequestID || cloudRequestID || makeRequestId(phase === 'initial' ? 'cloud-initial' : 'cloud-followup');
    invalidateCloudAttempt();
    const config = cloudConfigRef.current;
    const configKey = [config.endpoint, config.service, config.model, config.backendAddress, config.configured].join('|');
    const controller = new AbortController();
    const attempt = { generation: ++cloudGenerationRef.current, recordId, original: snapshot, revision: version, roundId, requestID: requestId, phase, question, reply, configKey, controller, cancelled: false, timedOut: false };
    cloudAttemptRef.current = attempt; cloudAbort.current = controller; setCloudStatus('sending'); setCloudError('');
    const timeoutMs = Math.max(250, Number((window as any).__LUCID_CLOUD_TIMEOUT_MS || 30000));
    const timeout = window.setTimeout(() => { attempt.timedOut = true; controller.abort(); }, timeoutMs);
    try {
      const response = await callCloud({ original: snapshot, phase, question, reply, requestID: requestId }, config, controller.signal);
      if (!isCurrentAttempt(attempt)) return;
      applyCloudResponse(recordId, response, phase, roundId, question, reply);
      setCloudStatus('done'); setSheet(null);
    } catch (error: any) {
      if (!isCurrentAttempt(attempt)) return;
      if (attempt.cancelled) return;
      setCloudStatus('error'); setCloudError(error?.name === 'AbortError' ? '请求超时；原文仍保留。' : cloudErrorText(error));
    } finally {
      window.clearTimeout(timeout);
      if (cloudAttemptRef.current === attempt) { cloudAttemptRef.current = null; cloudAbort.current = null; }
    }
  }
  function makeRequestId(prefix: string) { return uid(prefix).replace(/_/g, '-'); }
  function openCloudInitial() {
    const id = activeIdRef.current || activeId;
    if (!id) return;
    if (utf16Length(inputText) > MAX_ORIGINAL_UTF16) { setToast({ text: '内容较长，暂时不能自动整理；仍可保存或手动整理。' }); return; }
    if (!cloudConfigRef.current.configured) { void checkCloudAvailability(); }
    const requestID = makeRequestId('cloud-initial'); const roundID = uid('round');
    setCloudStatus('idle'); setCloudError(''); setCloudConfirmed(false); setCloudDraft({ phase: 'initial', question: '', reply: '' }); setCloudRequestID(requestID); setCloudRoundId(roundID); commit(id, { cloudRequestID: requestID, cloudRoundID: roundID, cloudQuestion: '' }); setSheet('cloud');
  }
  function openCloudFollowup() {
    if (!cloudQuestion || !clarifyAnswer.trim() || !activeId) return;
    const requestID = makeRequestId('cloud-followup');
    setCloudStatus('idle'); setCloudError(''); setCloudConfirmed(false); setCloudDraft({ phase: 'followup', question: cloudQuestion, reply: clarifyAnswer.trim() }); setCloudRequestID(requestID); commit(activeId, { cloudRequestID: requestID }); setSheet('cloud');
  }
  function skipCloudFollowup() {
    if (!activeId) return;
    invalidateCloudAttempt();
    const rec = recordsRef.current.find(r => r.id === activeId); const roundId = cloudRoundId || rec?.cloudRoundID || '';
    const rounds = (rec?.rounds || []).map(r => r.id === roundId ? { ...r, skipped: true, answered: false, phase: 'followup' as const, requestID: cloudRequestID || r.requestID } : r);
    commit(activeId, { rounds, cloudQuestion: '', step: 'cloudReview' });
    setCloudQuestion(''); setCloudReviewBack(true); go('cloudReview', activeId);
  }
  function loadCase(text: string) { if (text.trim()) primeService(); invalidateCloudAttempt(); setSheet(null); setActiveId(null); activeIdRef.current = null; setInputText(text); inputTextRef.current = text; setFragments([]); setSelectedType(null); setSaveStatus('saved'); setScreen('input'); pushScreen('input', null); }
  function openExample() { loadCase('我把新画发给老师，请他给点意见。老师还没有回复。我觉得他是不是嫌我画得差，有点难过。'); setToast({ text: '已填入示例，可以修改后再开始' }); }
  async function startTogether() {
    if (isBlank(inputText)) return;
    if (utf16Length(inputText) > MAX_ORIGINAL_UTF16) { setToast({ text: '内容较长，暂时不能自动整理；仍可保存或手动整理。' }); return; }
    const op = inputOpRef.current;
    const original = inputText;
    // Capture the record identity *after* it exists: entries without an active
    // record (examples / loadCase) must not be treated as stale just because the
    // id changed from null to a new id.
    const expectedId = activeIdRef.current || ensureActive(original);
    if (!expectedId) return;
    const stillCurrent = () => inputOpRef.current === op && inputTextRef.current === original && activeIdRef.current === expectedId && screenRef.current === 'input';
    if (!stillCurrent()) return;
    if (cloudConfigRef.current.configured) { openCloudInitial(); return; }
    // A read-only availability probe is already running: do not make the user
    // wait for it before reviewing their own text. The sheet reflects readiness
    // as soon as the probe settles.
    if (cloudProbeRef.current) { openCloudInitial(); return; }
    setAnalyzing(true);
    let ready = false;
    try { ready = await ensureCloudReady(); } finally { setAnalyzing(false); }
    if (!stillCurrent()) return;
    if (ready && cloudConfigRef.current.configured) { openCloudInitial(); return; }
    const local = await localRuleProvider.classify(original);
    if (!stillCurrent()) return;
    const parts = local.fragments.map(f => ({ kind: f.type, quote: f.text, reason: f.explanation || '本地规则建议', source: 'original' as const }));
    const facts = local.fragments.filter(f => f.type === 'fact').map(f => f.text).join('；');
    const guesses = local.fragments.filter(f => f.type === 'guess').map(f => f.text).join('；');
    const feelings = local.fragments.filter(f => f.type === 'feeling').map(f => f.text).join('；');
    const uncertain = local.fragments.filter(f => f.confirmation === 'uncertain').map(f => f.text).join('；');
    const response: CloudResult = { requestID: 'local-' + Date.now(), provider: 'Local Demo', model: 'local-rules', result: { parts, known: facts, interpretation: guesses, unknown: uncertain, question: '', summary: '基础整理：先把看到的几项分开。', suggestedAction: '', feeling: feelings } as any };
    applyCloudResponse(expectedId, response, 'initial', uid('round'), '', '');
    setToast({ text: '已用基础整理' });
  }
  function startDecision() {
    if (isBlank(inputText)) return;
    const id = activeIdRef.current || ensureActive(inputText); if (!id) return;
    invalidateDecisionAttempt();
    setDecisionOriginal(inputText); setDecisionOptions([]); setDecisionSelectedId(''); setDecisionError(''); setDecisionLoading(false); setDecisionSourceLabel('可以手填，或生成候选');
    go('decision', id);
  }
  async function generateDecision() {
    const id = activeIdRef.current; const original = decisionOriginal || inputText;
    if (!id || !original.trim() || decisionLoading) return;
    if (decisionAbortRef.current) return;
    if (utf16Length(original) > MAX_ORIGINAL_UTF16) { setDecisionError('内容较长，暂时不能生成候选；仍可手动填写和保存。'); return; }
    const generation = decisionGenerationRef.current + 1; decisionGenerationRef.current = generation;
    const controller = new AbortController(); decisionAbortRef.current = controller;
    const stale = () => decisionGenerationRef.current !== generation || decisionAbortRef.current !== controller || activeIdRef.current !== id || (decisionOriginal || inputTextRef.current) !== original || screenRef.current !== 'decision';
    if (!cloudConfigRef.current.configured) {
      setDecisionLoading(true);
      try { await ensureCloudReady(); } finally { if (!stale()) setDecisionLoading(false); }
      if (stale()) return;
      if (!cloudConfigRef.current.configured) { setDecisionError('暂时不可用，可手动填写。'); if (decisionAbortRef.current === controller) decisionAbortRef.current = null; return; }
    }
    const timeoutMs = Math.max(250, Number((window as any).__LUCID_CLOUD_TIMEOUT_MS || 30000));
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    setDecisionLoading(true); setDecisionError('');
    try {
      const response = await callDecisionOptions(original, cloudConfigRef.current, makeRequestId('decision'), controller.signal);
      if (decisionGenerationRef.current !== generation || activeIdRef.current !== id || inputTextRef.current !== original || decisionAbortRef.current !== controller) return;
      const aiOptions: DecisionChoice[] = response.options.map((o, index) => ({ id: `ai-${generation}-${index}`, text: o.text, source: o.source, quote: o.quote }));
      const merged = mergeDecisionOptions(decisionOptionsRef.current, aiOptions);
      setDecisionOptions(merged); decisionOptionsRef.current = merged; setDecisionSourceLabel('建议候选');
    } catch (error: any) {
      if (decisionGenerationRef.current !== generation || activeIdRef.current !== id || inputTextRef.current !== original || decisionAbortRef.current !== controller) return;
      if (error?.name === 'AbortError') setDecisionError('这次等待时间有点长；已有内容仍保留，可以重试或手动整理。');
      else setDecisionError(error?.status === 429 ? '请求有点多，请稍后重试或先手动整理。' : '这次没能整理，已有内容仍保留；可以重试或手动整理。');
    } finally {
      window.clearTimeout(timer);
      if (decisionGenerationRef.current === generation && decisionAbortRef.current === controller) { setDecisionLoading(false); decisionAbortRef.current = null; }
    }
  }
  function updateDecisionOptions(next: DecisionChoice[]) { decisionOptionsRef.current = next; setDecisionOptions(next); }
  function saveDecision() {
    const selected = decisionOptions.find(o => o.id === decisionSelectedId) || null;
    const selectedText = selectedDecisionText(decisionOptions, decisionSelectedId);
    if (!activeId || !selected || !selectedText) return;
    const options = decisionOptions.filter(o => o.text.trim()).map(o => ({ id: o.id, text: o.text.trim(), source: o.source, quote: o.quote || '' }));
    const decision = { options, selected: selectedText, selectedId: selected.id, sourceLabel: decisionSourceLabel };
    commit(activeId, { decision, status: 'settled', step: 'summary', treatment: 'letgo', actionStatus: 'none' });
    go('summary', activeId);
  }

  const drafts = getDrafts(records).sort((a, b) => b.updatedAt - a.updatedAt);
  const activeRecord = records.find(r => r.id === activeId) || null;
  const question = activeRecord ? clarifyQuestion(activeRecord) : '发生了什么，让你这样想？';
  const hasMixed = /[。！？；;]/.test(inputText) && inputText.length > 24;
  const closeSheet = () => setSheet(null);
  const showDev = import.meta.env.DEV;
  const isPublic = !['localhost', '127.0.0.1', '::1'].includes(window.location.hostname);

  return <div className="app-viewport">
    <div className={'phone ' + (keyboard ? 'keyboard-open' : '')}><div className="phone-inner">
      {screen === 'home' && <Home drafts={drafts} onWrite={() => openNew('text')} onSpeak={() => openNew('voice')} onContinue={id => { const rec = recordsRef.current.find(r => r.id === id); if (rec) loadRecord(rec); }} onViewAll={() => go('review', null)} onExample={openExample} onNav={s => { if (s === 'review') go('review', null); else if (s === 'account') go('account', null); }} />}
      {screen === 'input' && <InputScreen text={inputText} setText={setText} status={saveStatus} onBack={saveExit} onSave={saveExit} onOrganize={organize} onTogether={startTogether} onDecision={startDecision} onMic={startVoice} keyboard={keyboard} setKeyboard={setKeyboard} onRetry={retrySave} />}
      {screen === 'decision' && <DecisionScreen original={decisionOriginal || inputText} options={decisionOptions} selectedId={decisionSelectedId} setSelectedId={setDecisionSelectedId} setOptions={updateDecisionOptions} loading={decisionLoading} error={decisionError} sourceLabel={decisionSourceLabel} onBack={() => go('input', activeId)} onGenerate={generateDecision} onSave={saveDecision} cloudConfigured={cloudConfig.configured} lengthError={utf16Length(decisionOriginal || inputText) > MAX_ORIGINAL_UTF16 ? '内容较长，暂时不能生成候选；仍可手动填写和保存。' : ''} />}
      {screen === 'classify' && <FragmentClassifyV3 text={inputText} replyText={activeRecord?.rounds?.[activeRecord.rounds.length - 1]?.answer || ''} fragments={fragments} setFragments={updateFragments} onBack={() => go('input', activeId)} onContinue={continueClassify} onExamples={() => setSheet('examples')} onCloud={openCloudInitial} />}
      {screen === 'clarify' && <Clarify question={cloudQuestion || question} answer={clarifyAnswer} setAnswer={v => { setClarifyAnswer(v); if (activeId) commit(activeId, { step: 'clarify' }); }} rounds={activeRecord?.rounds || []} history={history} setHistory={setHistory} onBack={() => go('classify', activeId)} onSubmit={() => cloudQuestion ? openCloudFollowup() : submitClarify(false)} onSkip={() => cloudQuestion ? skipCloudFollowup() : submitClarify(true)} />}
      {screen === 'basis' && <BasisScreen state={basisChoice} guessText={fragments.find(f => f.type === 'guess')?.text} setState={v => { setBasisChoice(v); if (activeRecord) commit(activeRecord.id, { basis: v }); }} onBack={() => go('clarify', activeId)} onContinue={() => continueBasis(basisChoice || 'unclear')} />}
      {screen === 'settle' && <Settle choice={choice} setChoice={v => { setChoice(v); if (v === 'action' && !actionText && activeRecord?.suggestedAction) setActionText(activeRecord.suggestedAction); if (activeId) commit(activeId, { treatment: v, step: 'settle' }); }} actionText={actionText} setActionText={setActionText} onBack={() => go(cloudReviewBack ? 'cloudReview' : activeRecord?.basis ? 'basis' : 'clarify', activeId)} onContinue={continueSettle} onSaveLater={saveLater} originalText={activeRecord?.originalText || inputText} basis={basisChoice} />}
      {screen === 'cloudReview' && activeRecord && <CloudReview record={activeRecord} onBack={() => go('classify', activeId)} onEditResult={() => setSheet('result')} onContinue={() => { setCloudReviewBack(true); go('settle', activeId); }} />}
      {screen === 'summary' && activeRecord && <Summary record={activeRecord} onBack={backFromSummary} onHome={finishRecord} onAgain={againClarify} onAction={() => setSheet('action')} onUndo={() => updateAction('pending')} onEditResult={() => setSheet('result')} />}
      {screen === 'summary' && !activeRecord && <div className="screen"><StatusBar /><Header title="记录不存在" onBack={() => go('review', null)} /><div className="empty-state" style={{ flex: 1 }}><span className="empty-icon"><Icon name="file" size={25} /></span><h3>找不到这条记录</h3><p>它可能已删除，或链接已经失效。</p><Primary onClick={() => go('review', null)}>回到回看</Primary></div></div>}
      {screen === 'review' && <Review records={records} query={query} setQuery={setQuery} filter={filter} onSelectFilter={setFilter} onOpen={openFromReview} onNav={s => { if (s === 'home') go('home', null); if (s === 'account') go('account', null); }} initialScroll={reviewScroll} />}
      {screen === 'account' && <Account onPlus={() => go('plus', null)} onAppearance={() => setSheet('appearance')} onNav={s => go(s, null)} />}
      {screen === 'plus' && <Plus onBack={() => go('account', null)} cycle={cycle} setCycle={setCycle} onBuy={buy} />}
      {toast && <Toast text={toast.text} undo={toast.undo} onUndo={() => setToast(null)} />}
      {voice && <VoiceSheet state={voice} transcript={voiceTranscript} onClose={cancelVoice} onFinish={finishVoice} onStop={stopVoice} onRetry={startVoice} />}
      <Sheet open={sheet === 'examples'} onClose={closeSheet}><Examples onClose={closeSheet} /></Sheet>
      <Sheet open={sheet === 'cloud'} onClose={() => { invalidateCloudAttempt(); closeSheet(); }}><CloudConfirm config={cloudConfig} text={inputText} question={cloudDraft.question} reply={cloudDraft.reply} phase={cloudDraft.phase} confirmed={cloudConfirmed} setConfirmed={setCloudConfirmed} state={cloudStatus} error={cloudError} checking={cloudLoading} onRecheck={() => { void checkCloudAvailability(); }} onClose={() => { invalidateCloudAttempt(); closeSheet(); }} onSend={sendCloud} /></Sheet>
      <Sheet open={sheet === 'fragments'} onClose={closeSheet}><FragmentsSheet fragments={fragments} setFragments={setFragments} onClose={closeSheet} onConfirm={() => { if (activeId) commit(activeId, { fragments }); setSheet(null); }} /></Sheet>
      <Sheet open={sheet === 'appearance'} onClose={closeSheet}><Appearance mode={themeMode} setMode={setThemeMode} onClose={closeSheet} /></Sheet>
      <Sheet open={sheet === 'action'} onClose={closeSheet}>{activeRecord && <ActionSheet record={activeRecord} onClose={closeSheet} onDone={() => { updateAction('done'); setSheet(null); setToast({ text: '行动已完成', undo: true }); }} onCancel={() => { updateAction('cancelled'); setSheet(null); setToast({ text: '行动已取消', undo: true }); }} />}</Sheet>
      <Sheet open={sheet === 'result'} onClose={closeSheet}>{activeRecord && <ResultEditor record={activeRecord} onClose={closeSheet} onSave={result => { commit(activeRecord.id, { result, resultEdited: true, resultVersion: activeRecord.resultVersion + 1 }); setSheet(null); setToast({ text: '结果已保存' }); }} />}</Sheet>
      <Sheet open={sheet === 'purchase'} onClose={closeSheet}><Purchase state={pay} onClose={closeSheet} onRetry={() => { setPay('pending'); window.setTimeout(() => setPay('success'), 1100); }} onDone={() => { closeSheet(); go('account', null); }} /></Sheet>
      {analyzing && <div className="loading-overlay"><span className="spinner large" /><p>正在整理…</p></div>}
    </div></div>
    {showDev && <aside className="dev-panel"><div className="dev-brand"><span className="dev-dot" />LUCID MOBILE</div><p className="dev-note">React 交互预览 · 390 × 844</p><div className="dev-section"><label>页面</label>{screenList.map(s => <button key={s.key} className={'dev-screen ' + (screen === s.key ? 'active' : '')} onClick={() => go(s.key, s.key === 'home' ? null : activeId)}><span>{s.label}</span><small>{s.note}</small></button>)}</div><div className="dev-section"><label>主题</label><div className="theme-toggle">{(['system', 'light', 'dark'] as ThemeMode[]).map(m => <button key={m} className={themeMode === m ? 'active' : ''} onClick={() => setThemeMode(m)}>{m === 'system' ? '跟随系统' : m === 'light' ? '浅色' : '深色'}</button>)}</div></div><div className="dev-section"><label>状态演示</label><div className="dev-quick"><button onClick={() => { setScreen('plus'); setSheet('purchase'); setPay('failed'); }}>支付失败演示</button><button onClick={() => { setScreen('plus'); setSheet('purchase'); setPay('pending'); }}>支付确认中演示</button></div></div><div className="dev-section"><label>测试案例</label><div className="dev-quick"><button onClick={() => loadCase('刷到别人画得那么好，我练了这么久还是这样，可能真的没天赋。')}>A 自我评价</button><button onClick={() => loadCase('朋友一直没回我消息，是不是觉得我很烦。')}>B 人际关系</button><button onClick={() => loadCase('面试完三天没收到通知，感觉自己应该被淘汰了。')}>C 结果焦虑</button><button onClick={() => loadCase('老师通知我作业需要重新修改，周五之前提交。')}>D 明确事实</button><button onClick={() => loadCase('今天感觉很烦，什么都不想做。')}>E 纯情绪</button><button onClick={() => loadCase('朋友没回消息，老师也没有回复我的作业，我是不是哪里做错了？')}>F 多事件多推测</button><button onClick={() => loadCase('我把新画发给老师，请他给点意见。老师还没有回复。我觉得他是不是嫌我画得差，有点难过。')}>D01 老师未回复</button><button onClick={() => loadCase('老师回复说：“颜色不错，人物右手的比例需要调整。”')}>D02 老师已反馈</button><button onClick={() => loadCase('老师说我的海报有两处影响阅读，我听完挺泄气，觉得整张都没救了。')}>D03 两处反馈</button><button onClick={() => loadCase('会上同事让我补充预算依据。我不生气，也不委屈，就是有点紧张，怕自己解释不清。')}>D04 会议紧张</button></div></div><div className="dev-footer">主题偏好保存在 localStorage。语音使用浏览器真实 SpeechRecognition；无接口时明确提示改用键盘；不模拟成功。</div></aside>}
  </div>;
}
