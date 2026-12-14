import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  createRecord, loadRecords, writeRecords, uid, getDrafts, tagFor, statusFilter, searchableText, getSnippet,
  makeFragments, clarifyQuestion, hasConcreteEvent, getResult, isBlank, emptyResult, hasCloudResultSource, isBasicResult,
  type LucidRecord, type Screen, type TypeKey, type SummaryKind, type Step, type SaveState, type Fragment, type ClarificationRound, type ActionStatus,
} from './model';
import { localRuleProvider, mismatchWarning, explainFor } from './classification';
import { attemptRecordStamp, cloudDraftStamp } from './cloud-attempt.mjs';
import { probeCloudConfig, callCloud, callDecisionOptions, partsToFragments, emptyCloudConfig, primeService, CloudError, type CloudConfig, type CloudResult } from './cloud';
import { MAX_ORIGINAL_UTF16, utf16Length, mergeDecisionOptions, selectedDecisionText } from './decision-core.mjs';
import { normalizeField, shouldShowField, NEUTRAL_SUMMARY } from './display-rules.mjs';
import { layoutSource, splitFragment, mergeFragments } from './annotate-core.mjs';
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

// Normal use is a real responsive page. The device frame, mock status bar and
// mock keyboard only exist for an explicit showcase mode (?demo=1).
const DEMO_MODE = (() => { try { return new URLSearchParams(window.location.search).get('demo') === '1'; } catch { return false; } })();

function StatusGlyph({ name, size }: { name: keyof typeof STATUS_ICONS; size: number }) { const icon = STATUS_ICONS[name]; return <svg width={size} height={size} viewBox={icon.viewBox} fill="currentColor" aria-hidden="true" focusable="false"><path d={icon.path} /></svg>; }
function StatusBar() { if (!DEMO_MODE) return null; return <div className="statusbar" aria-hidden="true"><span>9:41</span><div className="status-icons"><StatusGlyph name="cell" size={16} /><StatusGlyph name="wifi" size={16} /><StatusGlyph name="battery" size={17} /></div></div>; }

const NAV_TABS: { key: Screen; label: string; icon: IconName }[] = [
  { key: 'home', label: '当下', icon: 'dot' },
  { key: 'review', label: '回看', icon: 'clock' },
  { key: 'account', label: '账户', icon: 'user' },
];
function BottomNav({ active, onNav }: { active: Screen; onNav: (s: Screen) => void }) {
  const select = (key: Screen) => { if (key === active) return; onNav(key); };
  return <nav className="bottom-nav" aria-label="主导航"><div className="nav-list">{NAV_TABS.map(t => <button key={t.key} data-tab={t.key} aria-current={active === t.key ? 'page' : undefined} className={'nav-item ' + (active === t.key ? 'active' : '')} onClick={() => select(t.key)}><Icon name={t.icon} size={19} /><span className="nav-label">{t.label}</span></button>)}</div></nav>;
}

function Header({ title, onBack, right }: { title: string; onBack?: () => void; right?: ReactNode }) { return <div className="app-header"><div className="header-side">{onBack && <button className="icon-button" onClick={onBack} aria-label="返回"><Icon name="back" size={22} /></button>}</div><div className="header-title">{title}</div><div className="header-side right">{right || null}</div></div>; }
function Primary({ children, disabled, onClick }: { children: ReactNode; disabled?: boolean; onClick?: () => void }) { return <button className="primary-button" disabled={disabled} onClick={onClick}>{children}</button>; }
function Sheet({ open, onClose, children, label }: { open: boolean; onClose: () => void; children: ReactNode; label?: string }) {
  const panelRef = useRef<HTMLElement | null>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    restoreRef.current = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    // Only visible, enabled controls, and nothing hidden from assistive tech.
    const focusables = () => Array.from(panel?.querySelectorAll<HTMLElement>('button, [href], input, textarea, select, summary, [tabindex]:not([tabindex="-1"])') || [])
      .filter(el => !el.hasAttribute('disabled') && !el.closest('[aria-hidden="true"]') && (el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0));
    const first = focusables()[0];
    if (first) first.focus(); else { panel?.setAttribute('tabindex', '-1'); panel?.focus(); }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); closeRef.current(); return; }
      if (event.key !== 'Tab') return;
      const items = focusables();
      if (!items.length) { event.preventDefault(); panel?.focus(); return; }
      const firstEl = items[0];
      const lastEl = items[items.length - 1];
      const activeEl = document.activeElement as HTMLElement | null;
      if (event.shiftKey && (activeEl === firstEl || !panel?.contains(activeEl))) { event.preventDefault(); lastEl.focus(); }
      else if (!event.shiftKey && activeEl === lastEl) { event.preventDefault(); firstEl.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      const back = restoreRef.current;
      if (back && typeof back.focus === 'function' && document.contains(back)) { try { back.focus(); } catch { /* ignore */ } }
    };
  }, [open]);
  if (!open) return null;
  return <div className="sheet-layer"><button className="sheet-backdrop" aria-label="关闭" onClick={onClose} /><section ref={panelRef} className="bottom-sheet" role="dialog" aria-modal="true" aria-label={label || '操作面板'}><div className="sheet-handle" />{children}</section></div>;
}
function Toast({ text, undo, onUndo }: { text: string; undo?: boolean; onUndo?: () => void }) { return <div className="toast" role="status"><span>{text}</span>{undo && <button type="button" onClick={onUndo}>撤销</button>}</div>; }
function Keyboard({ onKey }: { onKey: (k: string) => void }) { const rows = [['Q','W','E','R','T','Y','U','I','O','P'],['A','S','D','F','G','H','J','K','L'],['Z','X','C','V','B','N','M','⌫']]; return <div className="keyboard-dock" aria-hidden="true"><div className="keyboard-caption">模拟键盘</div>{rows.map((r, i) => <div className="key-row" key={i}>{r.map(k => <button key={k} onClick={() => onKey(k)}>{k}</button>)}</div>)}<div className="key-row"><button onClick={() => onKey(' ')}>空格</button></div></div>; }
function TypeCard({ type, selected, onClick }: { type: TypeKey; selected: boolean; onClick: () => void }) { const m = typeMeta[type]; return <button className={'type-card ' + (selected ? 'selected' : '')} onClick={onClick} style={{ '--type': m.color, '--type-soft': m.soft } as CSSProperties}><span className="type-icon" style={{ color: m.color, background: m.soft }}><Icon name={m.icon} size={21} /></span><span className="type-copy"><strong>{m.label}</strong><small>{m.sub}</small></span><span className={'radio-dot ' + (selected ? 'checked' : '')} style={selected ? { background: m.color, borderColor: m.color } : {}}>{selected && <Icon name="check" size={13} stroke="#fff" />}</span></button>; }

function SaveHint({ status, text, onRetry }: { status: SaveState; text: string; onRetry: () => void }) {
  if (!text.trim()) return <span className="save-status idle">还没写</span>;
  if (status === 'saving') return <span className="save-status saving"><span className="spinner" />正在保存…</span>;
  if (status === 'failed') return <button className="save-status failed" onClick={onRetry}><Icon name="rotate" size={14} />保存失败，点此重试</button>;
  return <span className="save-status saved"><Icon name="check" size={14} />已保存</span>;
}

function Home({ drafts, text, setText, status, onTogether, onSave, onOrganize, onDecision, onMic, onRetry, onContinue, onViewAll, onExample, onNav }: { drafts: LucidRecord[]; text: string; setText: (v: string) => void; status: SaveState; onTogether: () => void; onSave: () => void; onOrganize: () => void; onDecision: () => void; onMic: () => void; onRetry: () => void; onContinue: (id: string) => void; onViewAll: () => void; onExample: () => void; onNav: (s: Screen) => void }) {
  const areaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const el = areaRef.current; if (!el) return; el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 340) + 'px'; }, [text]);
  const over = text.length > MAX_ORIGINAL_UTF16;
  return <div className="screen home-screen"><div className="page">
    <header className="brand-row"><span className="brand">LUCID</span><span className="brand-note">把混在一起的想法，分开看</span></header>
    <div className="home-content">
      <div className="home-hero">
        <h1>此刻，什么让你有点挂心？</h1>
        <p>写下来就好。不点发送，不会送到任何地方。</p>
      </div>
      <div className="composer">
        <label className="sr-only" htmlFor="lucid-compose">现在想理一理的事</label>
        <textarea id="lucid-compose" ref={areaRef} value={text} onChange={e => setText(e.target.value)} placeholder="想到什么，就先写下来。" aria-describedby="lucid-compose-meta" />
        <div className="composer-footer" id="lucid-compose-meta">
          <SaveHint status={status} text={text} onRetry={onRetry} />
          <span className={'count' + (over ? ' over-limit' : '')}>{text.length}/{MAX_ORIGINAL_UTF16}</span>
        </div>
      </div>
      <div className="composer-actions">
        <Primary disabled={isBlank(text)} onClick={onTogether}>陪你理理</Primary>
        <button className="secondary-button" onClick={onSave} disabled={!text.trim()}>先存着</button>
        <button className="icon-button" aria-label="语音输入" onClick={onMic}><Icon name="mic" size={20} /></button>
      </div>
      <div className="secondary-actions">
        <button className="text-button" onClick={onOrganize} disabled={isBlank(text)}>手动整理</button>
        <span className="dot-sep" aria-hidden="true">·</span>
        <button className="text-button" onClick={onDecision} disabled={isBlank(text)}>做个选择</button>
      </div>
      {drafts.length > 0 && <section className="draft-section" aria-labelledby="drafts-title">
        <div className="section-head"><h2 id="drafts-title">继续上次</h2>{drafts.length > 3 && <button className="text-button subtle" onClick={onViewAll}>全部 {drafts.length} 条</button>}</div>
        <div className="draft-list">{drafts.slice(0, 3).map(r => <button className="draft-card" key={r.id} onClick={() => onContinue(r.id)}><div className="draft-meta"><span className={'mini-tag ' + (r.status === 'organizing' ? 'success' : 'saffron')}>{r.status === 'organizing' ? '整理中' : '草稿'}</span><span>{new Date(r.updatedAt).toLocaleDateString('zh-CN')}</span></div><p>{getSnippet(r, '')}</p></button>)}</div>
      </section>}
      <button className="text-button example-link" onClick={onExample}>先试试一个例子</button>
    </div>
    <BottomNav active="home" onNav={onNav} />
  </div></div>;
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

function fragmentStateLabel(f: Fragment) {
  if (f.confirmation === 'uncertain') return '待核对';
  if (f.source === 'manual') return '你改写的';
  if (f.confirmation === 'confirmed') return '你确认的';
  return f.source === 'cloud' ? '系统建议' : '基础建议';
}

function AnnotateScreen({ text, replyText = '', fragments, setFragments, onBack, onContinue, onCloud, onExamples }: { text: string; replyText?: string; fragments: Fragment[]; setFragments: (fragments: Fragment[]) => void; onBack: () => void; onContinue: () => void; onCloud: () => void; onExamples: () => void }) {
  const original = fragments.filter(f => f.origin !== 'reply');
  const reply = fragments.filter(f => f.origin === 'reply');
  const originalLayout = layoutSource(text, original);
  const replyLayout = layoutSource(replyText || '', reply);
  const placeable = new Set([...originalLayout.placed, ...replyLayout.placed].map(p => p.id));
  const [activeId, setActiveId] = useState<string>(fragments[0]?.id || '');
  const [dismissed, setDismissed] = useState<Record<string, boolean>>({});
  const [locateNote, setLocateNote] = useState('');
  const order = [...original, ...(replyText || reply.length ? reply : [])];
  const active = order.find(f => f.id === activeId) || order[0] || null;

  const replace = (next: Fragment[]) => setFragments(next);
  const changeType = (f: Fragment, type: TypeKey) => {
    // same type = confirm; different type = the user's own rewrite
    if (f.type === type) {
      replace(fragments.map(x => x.id === f.id ? { ...x, confirmation: 'confirmed', confirmed: true } : x));
      return;
    }
    replace(fragments.map(x => x.id === f.id ? { ...x, type, source: 'manual', confirmed: true, confirmation: 'confirmed' } : x));
  };
  const keepType = (f: Fragment) => replace(fragments.map(x => x.id === f.id ? { ...x, confirmation: 'confirmed', confirmed: true } : x));
  const markUncertain = (f: Fragment) => replace(fragments.map(x => x.id === f.id ? { ...x, confirmation: 'uncertain' } : x));
  const split = (f: Fragment) => {
    const container = f.origin === 'reply' ? replyText : text;
    const parts = splitFragment(container, f);
    if (!parts) { setLocateNote('这一段无法可靠拆分，已保留原样。'); return; }
    const index = fragments.findIndex(x => x.id === f.id);
    const left: Fragment = { ...f, id: f.id + 'a', text: parts[0].text, sourceStart: parts[0].start, sourceEnd: parts[0].end, source: 'manual', confirmed: true, confirmation: 'confirmed' };
    const right: Fragment = { ...f, id: f.id + 'b', text: parts[1].text, sourceStart: parts[1].start, sourceEnd: parts[1].end, source: 'manual', confirmed: true, confirmation: 'confirmed' };
    replace([...fragments.slice(0, index), left, right, ...fragments.slice(index + 1)]);
    setActiveId(left.id);
  };
  const mergeNext = (f: Fragment) => {
    const index = fragments.findIndex(x => x.id === f.id);
    const next = fragments[index + 1];
    if (!next || next.origin !== f.origin) { setLocateNote('只能合并同一段原文里的相邻批注。'); return; }
    const container = f.origin === 'reply' ? replyText : text;
    const merged = mergeFragments(container, f, next);
    if (!merged) { setLocateNote('这两段无法可靠合并，已保留原样。'); return; }
    const item: Fragment = { ...f, id: f.id + 'm', text: merged.text, sourceStart: merged.start, sourceEnd: merged.end, source: 'manual', confirmed: true, confirmation: 'confirmed' };
    replace([...fragments.slice(0, index), item, ...fragments.slice(index + 2)]);
    setActiveId(item.id);
  };
  const pick = (id: string) => {
    setActiveId(id);
    const target = document.querySelector<HTMLElement>(`[data-fragment="${id}"]`);
    const fragment = fragments.find(f => f.id === id);
    if (!target) {
      setLocateNote('这一段在原文里无法可靠定位，只按引用显示。');
      return;
    }
    setLocateNote(`已在原文中定位：${fragment ? typeMeta[fragment.type].label : ''}`);
    let reduce = false;
    try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { reduce = false; }
    try { target.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' }); } catch { /* ignore */ }
  };

  const renderRows = (container: string, layout: ReturnType<typeof layoutSource>, origin: 'original' | 'reply') => {
    if (!layout.rows.length) return null;
    return <div className="source-rows">{[...layout.rows].map(row => {
      const hostActive = !!active && layout.hostRow.get(active.id) === row.index;
      return <div className="source-row" key={origin + '-r' + row.index}>
        <p className="source-line">{row.segments.map((seg, i) => {
          if (!seg.fragmentId) return <span key={'plain-' + row.index + '-' + i}>{seg.text}</span>;
          const fragment = fragments.find(f => f.id === seg.fragmentId);
          if (!fragment) return <span key={'plain-' + row.index + '-' + i}>{seg.text}</span>;
          const meta = typeMeta[fragment.type];
          const isActive = active?.id === fragment.id;
          return <button
            key={'mark-' + (seg.first ? fragment.id : fragment.id + '-tail-' + row.index) + '-' + i}
            type="button"
            data-fragment={seg.first ? fragment.id : undefined}
            data-row={row.index}
            className={'mark' + (isActive ? ' active' : '') + (fragment.confirmation === 'uncertain' ? ' uncertain' : '')}
            onClick={() => setActiveId(fragment.id)}
            aria-pressed={isActive}
            aria-label={`${meta.label}：${seg.text}`}
            style={{ '--seg': meta.soft, '--seg-ink': meta.color } as CSSProperties}
          >{seg.text}{seg.first && <sup className="mark-tag" aria-hidden="true">{meta.label}</sup>}</button>;
        })}</p>
        {hostActive && active && <div className="inline-note">{renderEditor(active, container)}</div>}
      </div>;
    })}</div>;
  };

  const renderEditor = (f: Fragment, container: string) => {
    const meta = typeMeta[f.type];
    const located = placeable.has(f.id) && (f.origin === 'reply' ? container === (replyText || '') : true);
    const warning = f.suggestedType && f.suggestedType !== f.type ? mismatchWarning(f.suggestedType, f.type) : '';
    return <>
      <div className="note-head">
        <span className="note-type" style={{ color: meta.color, background: meta.soft }}>{meta.label}</span>
        <span className={'note-state' + (f.confirmation === 'uncertain' ? ' uncertain' : '')}>{fragmentStateLabel(f)}</span>
        {!located && <span className="note-state muted">引用</span>}
      </div>
      <p className="note-quote">“{f.text}”</p>
      <div className="type-chips" role="group" aria-label="调整这段的分类">
        {(Object.keys(typeMeta) as TypeKey[]).map(t => <button key={t} type="button" className={'type-chip ' + (f.type === t ? 'selected' : '')} onClick={() => changeType(f, t)} style={f.type === t ? { background: typeMeta[t].soft, color: typeMeta[t].color, borderColor: typeMeta[t].color } : {}}>{typeMeta[t].label}</button>)}
      </div>
      <div className="note-actions">
        <button type="button" className="text-button" onClick={() => keepType(f)}>保留这个分类</button>
        <button type="button" className="text-button" onClick={() => markUncertain(f)}>暂不确定</button>
        <details className="note-more"><summary className="text-button">更多</summary><div className="note-more-body">
          <button type="button" className="text-button" onClick={() => split(f)}>拆分这段</button>
          <button type="button" className="text-button" onClick={() => mergeNext(f)}>与下一段合并</button>
        </div></details>
      </div>
      {warning && !dismissed[f.id] && <div className="note-warning"><p>{warning}</p><div className="note-warning-actions"><button type="button" className="text-button" onClick={() => { if (f.suggestedType) changeType(f, f.suggestedType); setDismissed(v => ({ ...v, [f.id]: true })); }}>换成建议的分类</button><button type="button" className="text-button" onClick={() => setDismissed(v => ({ ...v, [f.id]: true }))}>保留我的选择</button></div></div>}
      <p className="note-explain">{explainFor(f.type, f.text)}</p>
    </>;
  };

  return <div className="screen annotate-screen">
    <Header title="分开看" onBack={onBack} right={<button type="button" className="text-button" onClick={onExamples}>看例子</button>} />
    <div className="annotate-layout">
      <section className="source-panel" aria-label="你的原话">
        <div className="panel-head"><span className="eyebrow">你的原话</span><span className="muted-note">{original.length} 处批注</span></div>
        <div className="split-line" aria-hidden="true" />
        {original.length ? renderRows(text, originalLayout, 'original') : <p className="source-line plain">{text}</p>}
        {(replyText || reply.length > 0) && <div className="reply-block">
          <div className="panel-head"><span className="eyebrow">你的补答</span><span className="muted-note">与原文分开</span></div>
          {replyText ? renderRows(replyText, replyLayout, 'reply') : <p className="muted-note">补答内容没有保留在这里，下面的批注按引用显示。</p>}
        </div>}
        <p className="legend">颜色只是提示，文字标签才是分类。批注仍是建议，确认前不算定论。</p>
      </section>
      <aside className="notes-panel" aria-label="批注列表">
        <div className="panel-head"><span className="eyebrow">批注</span><button type="button" className="text-button" onClick={onCloud}>帮我分开看</button></div>
        <p className="locate-status" role="status">{locateNote}</p>
        <p className="mobile-hint">点原文里的标记，可以展开对应批注。</p>
        {order.length ? <ol className="notes-list">{order.map(f => <li key={f.id} className={'note' + (active?.id === f.id ? ' active' : '') + (placeable.has(f.id) ? '' : ' quote-only')}>
          <div className="note-summary">
            <button type="button" className="note-jump" onClick={() => pick(f.id)} aria-expanded={active?.id === f.id} aria-controls={'note-editor-' + f.id}>
              <span className="note-head">
                <span className="note-type" style={{ color: typeMeta[f.type].color, background: typeMeta[f.type].soft }}>{typeMeta[f.type].label}</span>
                <span className={'note-state' + (f.confirmation === 'uncertain' ? ' uncertain' : '')}>{fragmentStateLabel(f)}</span>
                {!placeable.has(f.id) && <span className="note-state muted">引用</span>}
              </span>
              <span className="note-quote">“{f.text}”</span>
            </button>
          </div>
          {active?.id === f.id && <div className="note-editor" id={'note-editor-' + f.id}>{renderEditor(f, f.origin === 'reply' ? replyText : text)}</div>}
        </li>)}</ol> : <p className="muted-note">这段里还没有可以分开的部分。</p>}
      </aside>
    </div>
    <div className="bottom-area"><Primary disabled={!fragments.length} onClick={onContinue}>继续理一理</Primary></div>
  </div>;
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

function ResultCards({ result, onEditResult, edited = false, saved = true, stale = false }: { result: ReturnType<typeof getResult>; onEditResult: () => void; edited?: boolean; saved?: boolean; stale?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  // An unsaved first result must not claim it is already saved.
  const neutral = saved ? NEUTRAL_SUMMARY : '先把这件事放在这里，想补充时再继续。';
  const all = [
    { key: 'known', label: '已知', icon: 'eye' as IconName, text: normalizeField(result.known) },
    { key: 'feeling', label: '感受', icon: 'heart' as IconName, text: normalizeField(result.feeling) },
    { key: 'guess', label: '推测', icon: 'cloud' as IconName, text: normalizeField(result.interpretation) },
    { key: 'unknown', label: '未知', icon: 'help' as IconName, text: normalizeField(result.unknown) },
    { key: 'summary', label: '小结', icon: 'file' as IconName, text: normalizeField(result.summary), long: true },
  ];
  // Display-only filter: empty fields and pure commentary about the user, the
  // material or the process are not shown. Stored text is never changed.
  const visible = all.filter(card => shouldShowField(card.key, card.text, edited));
  // On the first result screen the summary answers the question, so it leads.
  const cards = saved ? visible : [...visible].sort((a, b) => (a.key === 'summary' ? -1 : b.key === 'summary' ? 1 : 0));
  const summaryHidden = !visible.some(card => card.key === 'summary');
  const staleNote = stale ? '分类已经更新，这次小结需要你重新确认。' : '';
  if (!cards.length) return <div className="summary-empty-block">{staleNote && <p className="summary-neutral">{staleNote}</p>}<p className="summary-neutral">{neutral}</p><button type="button" className="text-button" onClick={onEditResult}>手动补充</button></div>;
  return <>
    {staleNote && <p className="summary-neutral">{staleNote}</p>}
    <div className="result-semantic-list">{cards.map(card => <article key={card.key} className={`semantic-card ${card.key}` + (card.long ? ' long' : '')} aria-label={card.label}><div className="semantic-card-head"><span className="semantic-icon"><Icon name={card.icon} size={18} /></span><span className="semantic-label">{card.label}</span>{card.long && <button className="semantic-expand" aria-label={expanded ? '收起小结' : '展开小结'} aria-expanded={expanded} onClick={() => setExpanded(v => !v)}><Icon name={expanded ? 'down' : 'right'} size={16} /></button>}<button className="semantic-edit-button" aria-label={`编辑${card.label}`} onClick={onEditResult}><Icon name="pen" size={16} /></button></div><p className={card.long && !expanded ? 'clamped' : ''}>{card.text}</p></article>)}</div>
    {summaryHidden && <p className="summary-neutral">{neutral}</p>}
  </>;
}

function Summary({ record, onBack, onHome, onAgain, onAction, onUndo, onEditResult, onNote, onReorganize }: { record: LucidRecord; onBack: () => void; onHome: () => void; onAgain: () => void; onAction: () => void; onUndo: () => void; onEditResult: () => void; onNote: () => void; onReorganize?: () => void }) {
  const [history, setHistory] = useState(false);
  const result = getResult(record);
  const status = record.actionStatus;
  const kind = record.treatment || 'letgo';
  const title = record.decision ? '做个选择' : kind === 'action' ? '做一小步' : kind === 'late' ? '晚点再看' : '先放下';
  return <div className="screen"><StatusBar /><Header title="本次小结" onBack={onBack} /><div className="scroll-area summary"><div className="summary-status"><span className={'mini-tag ' + (status === 'done' ? 'success' : status === 'cancelled' ? 'muted' : '')}>{status === 'done' ? '行动已完成' : status === 'cancelled' ? '行动已取消' : record.status === 'settled' ? '已收束' : '整理中'}</span><span>{new Date(record.updatedAt).toLocaleDateString('zh-CN')}</span></div><h2 className="summary-title">{title}</h2><ResultCards result={result} onEditResult={onEditResult} edited={!!record.resultEdited} stale={!!record.resultStale} saved />{record.note && <div className="action-card note-card"><div className="action-card-head"><span>补记</span></div><p>{record.note}</p></div>}{record.decision && <div className="action-card decision-summary-card"><div className="action-card-head"><span>我的选择</span><span className="action-state">{safeDecisionSourceLabel(record.decision.sourceLabel)}</span></div><p>{record.decision.selected}</p><small>{record.decision.options.length} 个候选 · 仅记录倾向，未创建待办</small></div>}{kind === 'action' && <div className={'action-card ' + status}><div className="action-card-head"><span>下一步</span><span className="action-state">{status === 'done' ? '已完成' : status === 'cancelled' ? '已取消' : '待行动'}</span></div><p>{record.actionText || '待补充行动'}</p>{status === 'pending' && <button className="action-do" onClick={onAction}>处理行动 <Icon name="right" size={15} /></button>}{status !== 'pending' && <button className="undo-inline" onClick={onUndo}><Icon name="rotate" size={14} />撤销/重新开启</button>}</div>}{kind === 'late' && record.actionText && <div className="action-card"><div className="action-card-head"><span>待确认信息</span></div><p>{record.actionText}</p></div>}<button className="history-row" onClick={() => setHistory(!history)}><span><Icon name="file" size={18} />原文与澄清</span><Icon name={history ? 'down' : 'right'} size={17} /></button>{history && <div className="history-panel source-panel"><p>原文：{record.originalText}</p>{record.rounds.map((r, i) => <div className="round-item" key={i}><small>之前</small><p>{r.question}</p><p>{r.skipped ? '先跳过' : r.answer}</p></div>)}<small>原文与澄清</small></div>}<div className="bottom-area"><Primary onClick={onHome}>完成</Primary><button className="text-button" onClick={onAgain}>再次澄清</button>{kind === 'late' && <button type="button" className="text-button" onClick={onNote}>补记一句</button>}{onReorganize && <button type="button" className="text-button" onClick={onReorganize}>用 AI 重新整理</button>}</div></div></div>;
}

function CloudReview({ record, onBack, onLeave, onEditResult, onContinue, onClarify, onReclassify, onReorganize }: { record: LucidRecord; onBack: () => void; onLeave: () => void; onEditResult: () => void; onContinue: () => void; onClarify: () => void; onReclassify: (id: string, type: TypeKey) => void; onReorganize?: () => void }) {
  const result = getResult(record);
  const sourceLabel = hasCloudResultSource(record) ? '整理结果' : '基础整理';
  // Only the current round counts: an older round's follow-up must not hide a
  // new round's question.
  const curRound = (record.rounds || []).find(r => r.id === record.cloudRoundID) || (record.rounds || [])[(record.rounds || []).length - 1];
  const followupAsked = (curRound?.phase || 'initial') === 'followup';
  const hasQuestion = Boolean(record.cloudQuestion) && !followupAsked;
  const originalFragments = (record.fragments || []).filter(f => f.origin !== 'reply');
  return <div className="screen"><StatusBar /><Header title="确认这次整理" onBack={onLeave} /><div className="scroll-area summary"><div className="summary-status"><span className="mini-tag success">{sourceLabel}</span></div><ResultCards result={result} onEditResult={onEditResult} edited={!!record.resultEdited} stale={!!record.resultStale} saved={false} />
    {hasQuestion && <div className="optional-question"><p>还有一个小问题，可以补充一句。不回答也可以直接继续。</p><button type="button" className="text-button" onClick={onClarify}>补充一句（可选）</button></div>}
    {originalFragments.length > 0 && <details className="quick-classify"><summary className="text-button">逐句改一改分类</summary><div className="quick-classify-list">{originalFragments.map(f => <div key={f.id} className="quick-row"><p>{f.text}</p><div className="type-chips" role="group" aria-label="改分类">{(Object.keys(typeMeta) as TypeKey[]).map(t => <button key={t} type="button" className={'type-chip ' + (f.type === t ? 'selected' : '')} onClick={() => onReclassify(f.id, t)}>{typeMeta[t].label}</button>)}</div></div>)}</div></details>}
    <div className="bottom-area"><Primary onClick={onContinue}>确认并收尾</Primary><div className="cloudreview-links">{onReorganize && <button type="button" className="text-button" onClick={onReorganize}>用 AI 重新整理</button>}<button type="button" className="text-button" onClick={onLeave}>不采用，先退出</button><button type="button" className="text-button" onClick={onBack}>查看原话批注</button></div></div></div></div>;
}

const REVIEW_FILTERS = ['全部', '待行动', '晚点再看', '已放下'];
// The review card leads with the effective summary when there is one; the full
// original text stays in the record detail and remains searchable.
function reviewDigest(record: LucidRecord): string {
  const s = (getResult(record).summary || '').trim();
  if (!s) return '';
  return shouldShowField('summary', s, !!record.resultEdited) ? s : '';
}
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
  return <div className="screen"><StatusBar /><Header title="回看" right={filterButton} /><div className="scroll-area review" ref={ref}><div className="search-box"><Icon name="search" size={18} /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索记录" />{query && <button className="icon-button tiny" onClick={() => setQuery('')} aria-label="清空搜索"><Icon name="x" size={15} /></button>}</div><div className="record-list">{!records.length ? <div className="empty-state"><span className="empty-icon"><Icon name="file" size={25} /></span><h3>还没有记录</h3><p>先去「当下」写一条，或从草稿继续。</p></div> : shown.length ? shown.map(r => <button className="record-card" key={r.id} onClick={() => onOpen(r.id)}><div className="record-head"><span className={'mini-tag ' + (tagFor(r) === '草稿' ? 'saffron' : tagFor(r) === '整理中' ? 'success' : 'linen')}>{tagFor(r)}</span><span>{new Date(r.updatedAt).toLocaleDateString('zh-CN')}</span></div><p>{query ? highlight(getSnippet(r, query), query) : (reviewDigest(r) || getSnippet(r, ''))}</p></button>) : <div className="empty-state"><span className="empty-icon"><Icon name="search" size={25} /></span><h3>{query ? '没有找到记录' : '当前筛选没有记录'}</h3><p>{query ? '换个关键词，或清空搜索再看看。' : '换个筛选条件试试。'}</p></div>}</div></div><BottomNav active="review" onNav={onNav} /></div>;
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
  return <><div className="sheet-heading"><h3>{phase === 'initial' ? '帮我分开看' : '确认发送这次补答'}</h3><button className="icon-button tiny" onClick={onClose}><Icon name="x" size={18} /></button></div><p className="muted-note">{phase === 'initial' ? '确认后，会把这段原文发给外部 AI 服务来整理。' : '确认后，会把原文、上面的问题和你写的补答，一起发给外部 AI 服务。'}</p><div className="cloud-preview"><small>本次原文</small><p>{text}</p>{phase === 'followup' && <><small className="cloud-sub-label">需要确认的问题</small><p>{question}</p><small className="cloud-sub-label">你的补答</small><p>{reply || '（这次先跳过补答）'}</p></>}</div>{config.configured ? <label className="cloud-confirm"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />{phase === 'initial' ? '我同意发送这段原文' : '我同意发送原文、问题和补答'}</label> : checking ? <p className="muted-note">正在准备…</p> : <div className="cloud-warning">暂时无法发送，可以改用手动整理。<button className="text-button" onClick={onRecheck}>再试一次</button></div>}{error && <div className="cloud-error">{error}</div>}<div className="cloud-buttons"><button className="secondary-button" onClick={onClose}>取消 / 手动整理</button><Primary disabled={!config.configured || !confirmed || state === 'sending' || (phase === 'followup' && !reply.trim())} onClick={onSend}>{state === 'sending' ? '正在整理…' : '确认发送'}</Primary></div></>;
}

function FragmentsSheet({ fragments, setFragments, onClose, onConfirm }: { fragments: Fragment[]; setFragments: (f: Fragment[]) => void; onClose: () => void; onConfirm: () => void }) {
  const cycle = (id: string) => { const order: TypeKey[] = ['fact', 'feeling', 'guess', 'action']; setFragments(fragments.map(f => f.id === id ? { ...f, type: order[(order.indexOf(f.type) + 1) % 4] } : f)); };
  return <><div className="sheet-heading"><h3>分开看看</h3><button className="icon-button tiny" onClick={onClose}><Icon name="x" size={18} /></button></div><p className="muted-note">这些是从原文里找到的片段，只作建议；点类型可以改。</p><div className="fragments-list">{fragments.length ? fragments.map(f => <button className="fragment-row" key={f.id} onClick={() => cycle(f.id)}><span>{f.text}</span><small style={{ color: typeMeta[f.type].color }}>{typeMeta[f.type].label}</small></button>) : <p className="muted-note">当前原文没有可拆的片段，可以直接整体选择类型。</p>}</div><div className="sheet-links"><button onClick={() => { setFragments([]); onClose(); }}>暂不拆分</button><button onClick={onConfirm}>这样分可以</button></div></>;
}

function ActionSheet({ record, onClose, onDone, onCancel }: { record: LucidRecord; onClose: () => void; onDone: () => void; onCancel: () => void }) { return <><div className="sheet-heading"><h3>处理行动</h3><button className="icon-button tiny" onClick={onClose}><Icon name="x" size={18} /></button></div><div className="action-sheet-card"><span className="mini-tag">待行动</span><p>{record.actionText || '待补充行动'}</p><small>来自本次整理 · 行动</small></div><div className="action-sheet-buttons"><Primary onClick={onDone}><Icon name="check" size={18} />标记已完成</Primary><button className="secondary-button" onClick={onCancel}><Icon name="ban" size={18} />取消这次行动</button></div></>; }
function Appearance({ mode, setMode, onClose }: { mode: ThemeMode; setMode: (m: ThemeMode) => void; onClose: () => void }) { const opts = [{ key: 'system' as ThemeMode, icon: 'monitor' as IconName, title: '跟随系统', desc: '按设备外观自动切换' }, { key: 'light' as ThemeMode, icon: 'sun' as IconName, title: '浅色', desc: '暖白纸面与松绿' }, { key: 'dark' as ThemeMode, icon: 'moon' as IconName, title: '深色', desc: '弱光环境下更柔和' }]; return <><div className="sheet-heading"><h3>外观</h3><button className="icon-button tiny" onClick={onClose}><Icon name="x" size={18} /></button></div><p className="muted-note">切换只改变外观，不丢失当前编辑与位置。</p><div className="appearance-list">{opts.map(o => <button key={o.key} className={'appearance-row ' + (mode === o.key ? 'selected' : '')} onClick={() => setMode(o.key)}><span className="appearance-icon"><Icon name={o.icon} size={20} /></span><span><strong>{o.title}</strong><small>{o.desc}</small></span><span className="radio-dot">{mode === o.key && <Icon name="check" size={13} stroke="#fff" />}</span></button>)}</div></>; }
function ResultEditor({ record, onClose, onSave }: { record: LucidRecord; onClose: () => void; onSave: (result: { known: string; interpretation: string; unknown: string; feeling: string; summary?: string }, baseline: { known: string; interpretation: string; unknown: string; feeling: string; summary?: string }) => boolean }) {
  const [value, setValue] = useState(getResult(record));
  const [baseline] = useState(getResult(record));
  const [err, setErr] = useState('');
  const fields: { key: keyof typeof value; label: string }[] = [{ key: 'known', label: '目前知道的' }, { key: 'interpretation', label: '我的解释' }, { key: 'unknown', label: '还不确定的' }, { key: 'feeling', label: '我的感受' }, { key: 'summary', label: '小结' }];
  return <><div className="sheet-heading"><h3>编辑本次结果</h3><button className="icon-button tiny" onClick={onClose}><Icon name="x" size={18} /></button></div><p className="muted-note">只会更新这次结果，不改动原文和历史记录。</p><div className="result-editor">{fields.map(f => <label key={f.key}><span>{f.label}</span><textarea value={value[f.key] || ''} onChange={e => setValue(v => ({ ...v, [f.key]: e.target.value }))} placeholder="留空则不展示" /></label>)}</div>{err && <p className="cloud-error" role="alert">{err}</p>}<Primary onClick={() => { const ok = onSave(value, baseline); if (!ok) setErr('没能保存，请再试一次。你写的还在这个编辑框里。'); }}>保存结果</Primary></>;
}

function NoteEditor({ record, onClose, onSave }: { record: LucidRecord; onClose: () => void; onSave: (text: string) => boolean }) {
  const [text, setText] = useState(record.note || '');
  const [err, setErr] = useState('');
  return <><div className="sheet-heading"><h3>补记一句</h3><button className="icon-button tiny" onClick={onClose}><Icon name="x" size={18} /></button></div><p className="muted-note">补记会存进这条记录，不改原文，也不会重新发送。</p><textarea className="note-editor-input" value={text} onChange={e => setText(e.target.value)} placeholder="例如：明天再问一句" /><div className="sheet-links"><button onClick={onClose}>先不记</button><button onClick={() => { const ok = onSave(text.trim()); if (!ok) setErr('没能保存，请再试一次。'); }}>保存补记</button></div>{err && <p className="cloud-error" role="alert">{err}</p>}</>;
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
  // Which record+round the in-memory reply draft belongs to (never persisted).
  const clarifyScopeRef = useRef<string | null>(null);
  const [sheet, setSheet] = useState<'examples' | 'appearance' | 'action' | 'purchase' | 'fragments' | 'result' | 'cloud' | 'note' | null>(null);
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
  const cloudAttemptRef = useRef<{ generation: number; recordId: string; original: string; revision: number; roundId: string; requestID: string; phase: 'initial' | 'followup'; question: string; reply: string; configKey: string; controller: AbortController; cancelled: boolean; timedOut: boolean; recordStamp: string; draftStamp: string } | null>(null);
  const cloudDraftRef = useRef(cloudDraft);
  const cloudTokenRef = useRef({ requestID: cloudRequestID, roundId: cloudRoundId });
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
  const [toast, setToast] = useState<{ text: string; undo?: boolean; undoAction?: { recordId: string; restore: ActionStatus } } | null>(null);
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
  useEffect(() => { cloudDraftRef.current = cloudDraft; }, [cloudDraft]);
  useEffect(() => { cloudTokenRef.current = { requestID: cloudRequestID, roundId: cloudRoundId }; }, [cloudRequestID, cloudRoundId]);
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
  useEffect(() => { const onPop = () => { try { settlePendingWrites(); } catch { /* ignore */ } inputOpRef.current += 1; invalidateCloudAttempt(); invalidateDecisionAttempt(); setToast(null); const p = new URLSearchParams(window.location.search); const s = p.get('screen') as Screen | null; if (s === 'review' && screenRef.current !== 'review') { setQuery(''); setFilter('全部'); setReviewScroll(0); } if (s && screenList.some(x => x.key === s)) setScreen(s); if (s === 'home') { setActiveId(null); activeIdRef.current = null; setInputText(''); inputTextRef.current = ''; resetRecordScopedUi(); setSaveStatus('saved'); } const rid = p.get('record'); if (rid) { const rec = recordsRef.current.find(r => r.id === rid); if (rec) loadRecord(rec, false); } }; window.addEventListener('popstate', onPop); return () => window.removeEventListener('popstate', onPop); }, []);

  const CLOUD_PROBE_COOLDOWN_MS = 6000;
  function checkCloudAvailability(force = false): Promise<boolean> {
    const inflight = cloudProbeRef.current;
    if (inflight) return inflight.promise;
    if (cloudConfigRef.current.configured) { setCloudAvailability('ready'); return Promise.resolve(true); }
    if (!force && cloudProbeStartedAtRef.current && Date.now() - cloudProbeStartedAtRef.current < CLOUD_PROBE_COOLDOWN_MS) {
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
    // The record must be exactly the snapshot taken when this request was sent:
    // pending request/round ids are only written after a valid response, so this
    // also validates that the token, pending round and record fields did not move.
    if (attemptRecordStamp(rec) !== attempt.recordStamp) return false;
    if (cloudTokenRef.current.requestID !== attempt.requestID || cloudTokenRef.current.roundId !== attempt.roundId) return false;
    if (cloudDraftStamp(cloudDraftRef.current) !== attempt.draftStamp) return false;
    const cfg = cloudConfigRef.current;
    const key = [cfg.endpoint, cfg.service, cfg.model, cfg.backendAddress, cfg.configured].join('|');
    return key === attempt.configKey;
  }
  function settlePendingWrites() { if (saveTimer.current) { window.clearTimeout(saveTimer.current); saveTimer.current = null; } return flushWriteNow(); }
  function ensureActive(text = inputText) { if (activeId) return activeId; if (!text.trim()) return null; const rec = createRecord(text); const next = [...recordsRef.current, rec]; recordsRef.current = next; setRecords(next); setActiveId(rec.id); activeIdRef.current = rec.id; dirtyRef.current = true; return rec.id; }
  // Persist whatever is in the composer before leaving it. A failed write blocks
  // the navigation so the user never loses text. Settled records are never
  // rewritten from the composer.
  function leaveComposer(): boolean {
    settlePendingWrites();
    const text = inputTextRef.current;
    if (!text.trim()) return true;
    const id = activeIdRef.current;
    if (!id) return true;
    const current = recordsRef.current.find(r => r.id === id);
    if (!current) return true;
    if (current.status === 'settled') return true;
    if (current.originalText === text) {
      if (current.saveStatus === 'failed') { setToast({ text: '没能保存，请再试一次' }); return false; }
      return true;
    }
    const ok = commit(id, { originalText: text, status: 'draft', step: current.step });
    if (!ok) { setToast({ text: '没能保存，请再试一次' }); return false; }
    return true;
  }
  // Everything that belongs to one record's editing session. Called when
  // leaving the record (home / example / new) so nothing from record A can
  // preselect a choice, carry an action text or a reply draft into record B.
  function resetRecordScopedUi() {
    setSelectedType(null); setFragments([]); setActiveFragmentId('');
    setClarifyAnswer(''); clarifyScopeRef.current = null;
    setHistory(false); setChoice(null); setBasisChoice(null); setActionText('');
    setCloudQuestion(''); setCloudRoundId(''); setCloudRequestID(''); setCloudResult(null); setCloudReviewBack(false);
    setCloudDraft({ phase: 'initial', question: '', reply: '' });
    setCloudStatus('idle'); setCloudError(''); setCloudConfirmed(false);
  }
  // "New writing" on the home page starts detached from any previous record, so
  // a settled record is never edited by accident and drafts stay intact.
  function enterHome() {
    settlePendingWrites();
    setActiveId(null); activeIdRef.current = null;
    setInputText(''); inputTextRef.current = '';
    resetRecordScopedUi();
    setSaveStatus('saved');
    go('home', null);
  }
  function loadRecord(rec: LucidRecord, navigate = true) { if (!leaveComposer()) return; settlePendingWrites(); inputOpRef.current += 1; invalidateCloudAttempt(); invalidateDecisionAttempt(); setSheet(null); setToast(null); setActiveId(rec.id); activeIdRef.current = rec.id; setInputText(rec.originalText); inputTextRef.current = rec.originalText; setSelectedType(rec.category); setFragments(rec.fragments || []); setActiveFragmentId(rec.fragments?.[0]?.id || ''); { const ck = rec.id + '|' + (rec.cloudRoundID || ''); if (clarifyScopeRef.current !== ck) { setClarifyAnswer(''); clarifyScopeRef.current = null; } } setHistory(false); setChoice(rec.treatment); setBasisChoice(rec.basis as 'clear' | 'some' | 'unclear' | null); setActionText(rec.actionText); setCloudQuestion(rec.cloudQuestion || ''); setCloudRoundId(rec.cloudRoundID || ''); setCloudRequestID(rec.cloudRequestID || ''); setCloudResult(null); setCloudReviewBack(rec.step === 'cloudReview'); setCloudDraft({ phase: 'initial', question: '', reply: '' }); setCloudStatus('idle'); setCloudError(''); setCloudConfirmed(false); setDecisionOptions([]); setDecisionSelectedId(''); const loadedDecisionOptions = (rec.decision?.options || []).map((o, index) => ({ ...o, id: o.id || `legacy-${index}` })); const loadedSelected = loadedDecisionOptions.find(o => o.id === rec.decision?.selectedId) || loadedDecisionOptions.find(o => o.text === rec.decision?.selected); setDecisionOptions(loadedDecisionOptions); decisionOptionsRef.current = loadedDecisionOptions; setDecisionSelectedId(loadedSelected?.id || ''); setDecisionOriginal(rec.originalText); setSaveStatus(rec.saveStatus); setScreen(rec.status === 'settled' || rec.step === 'summary' ? 'summary' : rec.step); if (navigate) pushScreen(rec.status === 'settled' || rec.step === 'summary' ? 'summary' : rec.step, rec.id); }
  function pushScreen(next: Screen, recordId: string | null = activeId) { const url = new URL(window.location.href); url.searchParams.set('screen', next); if (recordId && next !== 'home' && next !== 'review') url.searchParams.set('record', recordId); else url.searchParams.delete('record'); window.history.pushState({ screen: next, recordId }, '', url); setScreen(next); setToast(null); }
  function go(next: Screen, recordId: string | null = activeId) { settlePendingWrites(); inputOpRef.current += 1; if (next === 'review' && screenRef.current !== 'review') { setQuery(''); setFilter('全部'); setReviewScroll(0); } invalidateCloudAttempt(); invalidateDecisionAttempt(); setKeyboard(false); setSheet(null); setVoice(null); setScreen(next); pushScreen(next, recordId); }
  function setText(v: string) {
    inputOpRef.current += 1;
    invalidateCloudAttempt();
    invalidateDecisionAttempt();
    if (v.trim()) primeService();
    const changed = v !== inputText;
    setInputText(v); inputTextRef.current = v;
    const id = activeIdRef.current || (v.trim() ? ensureActive(v) : null);
    if (changed && activeIdRef.current) {
      setCloudQuestion(''); setCloudRoundId(''); setCloudRequestID(''); setCloudResult(null); setCloudReviewBack(false);
      // Editing the original starts a new round: clear any reply draft and any
      // previous settle selection so they cannot leak into this edit.
      setClarifyAnswer(''); clarifyScopeRef.current = null;
      setChoice(null); setBasisChoice(null); setActionText(''); setHistory(false);
      setCloudDraft({ phase: 'initial', question: '', reply: '' }); setCloudStatus('idle'); setCloudError(''); setCloudConfirmed(false);
    }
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
        patch.resultStale = false;
        patch.resultEdited = false;
        patch.resultManual = undefined;
        patch.resultSource = undefined;
      }
      setSaveStatus('saving'); commit(id, patch, { coalesce: true });
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => { saveTimer.current = null; finalizeEditSave(id); }, 360);
    }
  }
  function retrySave() { if (activeId) { const ok = persist(recordsRef.current); setSaveStatus(ok ? 'saved' : 'failed'); if (ok) setToast({ text: '已重新保存' }); } }
  function updateFragments(next: Fragment[]) {
    invalidateCloudAttempt();
    setFragments(next);
    if (!activeIdRef.current) return;
    const rec = recordsRef.current.find(r => r.id === activeIdRef.current);
    const hasResult = !!rec && (Object.values(rec.result || {}).some(Boolean) || !!rec.resultEdited || !!(rec.resultManual && Object.keys(rec.resultManual).length));
    // Only a change to what a fragment *is* (its type or its text) makes a
    // stored result stale. Confirming the same type, or marking something
    // uncertain, must not throw away the model summary.
    const changed = !!rec && JSON.stringify((rec.fragments || []).map(f => [f.id, f.type, f.text])) !== JSON.stringify(next.map(f => [f.id, f.type, f.text]));
    const stale = hasResult && changed;
    // Do not reset the step: reclassifying from the first-result screen must
    // stay there after a refresh (the record keeps its own step).
    commit(activeIdRef.current, { fragments: next, category: next[0]?.type || rec?.category || null, categoryConfirmed: true, status: 'organizing', ...(stale ? { resultStale: true } : {}) });
  }
  // Reclassify one fragment from the first-result screen without leaving it.
  function reclassifyFragment(id: string, type: TypeKey) {
    const next = fragments.map(f => f.id === id
      ? (f.type === type ? { ...f, confirmation: 'confirmed' as const, confirmed: true } : { ...f, type, source: 'manual' as const, confirmed: true, confirmation: 'confirmed' as const })
      : f);
    updateFragments(next);
  }
  function openNew(kind: 'text' | 'voice') { const current = activeId ? recordsRef.current.find(r => r.id === activeId) : null; if (current && current.status !== 'settled' && inputText.trim()) commit(activeId, { originalText: inputText, status: 'draft', step: 'input', saveStatus: 'saved' }); setActiveId(null); activeIdRef.current = null; setInputText(''); inputTextRef.current = ''; resetRecordScopedUi(); setSaveStatus('saved'); go('input', null); if (kind === 'voice') window.setTimeout(startVoice, 260); }
  function saveDraftHome() {
    if (!inputText.trim()) return;
    const id = activeId || ensureActive(inputText);
    const ok = commit(id, { originalText: inputText, status: 'draft', step: 'input', saveStatus: 'saved' });
    if (!ok) { setToast({ text: '没能保存，请再试一次' }); return; }
    setActiveId(null); activeIdRef.current = null; setInputText(''); inputTextRef.current = ''; setSaveStatus('saved'); setToast({ text: '已存为草稿' });
  }
  function saveExit() {
    if (inputText.trim()) {
      const id = activeId || ensureActive(inputText);
      const ok = commit(id, { originalText: inputText, status: 'draft', step: 'input', saveStatus: 'saved' });
      if (!ok) { setToast({ text: '没能保存，请再试一次' }); return; }
    }
    enterHome();
  }
  async function organize() { if (isBlank(inputText)) return; const id = activeId || ensureActive(inputText); setAnalyzing(true); try { const result = await localRuleProvider.classify(inputText); await new Promise(r => window.setTimeout(r, 260)); commit(id, { originalText: inputText, fragments: result.fragments, status: 'organizing', step: 'classify', saveStatus: 'saved' }); setFragments(result.fragments); setActiveFragmentId(result.fragments[0]?.id || ''); setKeyboard(false); go('classify', id); } catch { setToast({ text: '分析没有完成，原文仍然保留，可以重试或手动整理。' }); } finally { setAnalyzing(false); } }
  function chooseType(t: TypeKey) { invalidateCloudAttempt(); setSelectedType(t); if (activeId) commit(activeId, { category: t, categoryConfirmed: true, status: 'organizing', step: 'classify' }); }
  function continueClassify() { if (!fragments.length) return; const id = activeId || ensureActive(inputText); const rec = recordsRef.current.find(r => r.id === id); const hasCloudResult = Boolean(rec && hasCloudResultSource(rec)); const hasGuess = fragments.some(f => f.type === 'guess' || f.confirmation === 'uncertain'); if (hasCloudResult) { commit(id, { fragments, category: fragments[0]?.type || rec?.category || null, categoryConfirmed: true, status: 'organizing', step: 'cloudReview', saveStatus: 'saved' }); setCloudReviewBack(true); go('cloudReview', id); } else if (hasGuess) { commit(id, { fragments, category: fragments[0]?.type || null, categoryConfirmed: true, status: 'organizing', step: 'clarify', saveStatus: 'saved' }); go('clarify', id); } else { commit(id, { fragments, category: fragments[0]?.type || 'fact', categoryConfirmed: true, status: 'organizing', step: 'settle', treatment: null, actionStatus: 'none', saveStatus: 'saved' }); setCloudReviewBack(false); go('settle', id); } }
  function submitClarify(skip = false) { if (!activeId) return; const rec = recordsRef.current.find(r => r.id === activeId); const q = rec ? clarifyQuestion(rec) : '你主要根据什么这样理解？'; const round = { id: uid('round'), question: q, answer: skip ? '' : clarifyAnswer.trim(), skipped: skip, createdAt: Date.now() }; const rounds = [...(rec?.rounds || []), round]; const impliedBasis: 'clear' | null = !skip && /有明确说明|明确说过|有明确依据/.test(clarifyAnswer) ? 'clear' : null; const guess = (rec?.fragments || []).find(f => f.type === 'guess'); if (impliedBasis) { commit(activeId, { rounds, basis: impliedBasis, basisByFragment: { ...(rec?.basisByFragment || {}), [guess?.id || 'record']: impliedBasis }, status: 'organizing', step: 'settle' }); setClarifyAnswer(''); go('settle', activeId); return; } commit(activeId, { rounds, status: 'organizing', step: 'basis' }); setClarifyAnswer(''); go('basis', activeId); }
  function continueBasis(basis: 'clear' | 'some' | 'unclear') { if (!activeId) return; const rec = recordsRef.current.find(r => r.id === activeId); const guess = (rec?.fragments || []).find(f => f.type === 'guess'); const basisByFragment = { ...(rec?.basisByFragment || {}), [guess?.id || 'record']: basis }; commit(activeId, { basis, basisByFragment, status: 'organizing', step: 'settle' }); go('settle', activeId); }
  function saveLater() { if (!activeId) return; const ok = commit(activeId, { status: 'organizing', step: 'settle' }); if (!ok) { setToast({ text: '没能保存，请再试一次' }); return; } setActiveId(null); activeIdRef.current = null; setInputText(''); inputTextRef.current = ''; enterHome(); setToast({ text: '已保存，之后可以继续' }); }
  function continueSettle() { if (!choice || !activeId) return; if (choice === 'action' && !actionText.trim()) return; const finalActionText = choice === 'action' || choice === 'late' ? actionText.trim() : ''; const ok = commit(activeId, { treatment: choice, actionText: finalActionText, actionStatus: choice === 'action' ? 'pending' : 'none', status: 'settled', step: 'summary' }); if (!ok) { setToast({ text: '没能保存，请再试一次' }); return; } go('summary', activeId); }
  function finishRecord() { if (activeId) { const ok = commit(activeId, { status: 'settled', step: 'summary' }); if (!ok) { setToast({ text: '没能保存，请再试一次' }); return; } } setActiveId(null); activeIdRef.current = null; setInputText(''); inputTextRef.current = ''; setCloudReviewBack(false); fromReviewRef.current = false; setFromReview(false); enterHome(); setToast({ text: '本次整理已收束' }); }
  // "不采用，先退出": leave the first-result screen without adopting anything.
  // The record stays as an unfinished (organizing) item, same id, so it can be
  // reopened from 回看 later.
  function leaveCloudReview() {
    const id = activeIdRef.current; if (!id) return;
    // Leaving without adopting must not keep a pending choice or action.
    const ok = commit(id, { status: 'organizing', step: 'cloudReview', treatment: null, actionStatus: 'none', actionText: '' });
    if (!ok) { setToast({ text: '没能保存，请再试一次' }); return; }
    enterHome();
    setToast({ text: '已存为草稿，想继续时从回看打开' });
  }
  function updateAction(status: 'pending' | 'done' | 'cancelled') { if (!activeId) return false; return commit(activeId, { actionStatus: status }); }
  // Mark an action done / cancelled. A failed save must not show success.
  function markAction(next: 'done' | 'cancelled') {
    const id = activeIdRef.current; if (!id) return;
    const ok = commit(id, { actionStatus: next });
    if (!ok) { setSheet(null); setToast({ text: '没能保存，请再试一次' }); return; }
    setSheet(null);
    // 撤销 = back to this record's pending state, bound to this record id.
    setToast({ text: next === 'done' ? '行动已完成' : '行动已取消', undo: true, undoAction: { recordId: id, restore: 'pending' } });
  }
  function undoActionFromToast() {
    const t = toast; if (!t) return;
    if (!t.undoAction) { setToast(null); return; }
    const ok = commit(t.undoAction.recordId, { actionStatus: t.undoAction.restore });
    if (!ok) { setToast({ text: '没能保存，请再试一次' }); return; }
    setToast({ text: '已撤销，回到待行动' });
  }
  function openFromReview(id: string) { const scroller = document.querySelector<HTMLElement>('.scroll-area.review'); setReviewScroll(scroller?.scrollTop || 0); const rec = recordsRef.current.find(r => r.id === id); if (rec) { fromReviewRef.current = true; setFromReview(true); loadRecord(rec, false); const next = rec.status === 'settled' || rec.step === 'summary' ? 'summary' : rec.step; pushScreen(next, rec.id); } }
  function againClarify() { setBasisChoice(null); setCloudQuestion(''); setCloudRoundId(''); setCloudRequestID(''); setCloudResult(null); setCloudReviewBack(false); setChoice(null); if (activeId) commit(activeId, { status: 'organizing', step: 'classify', basis: null, cloudQuestion: '', cloudRoundID: '', cloudRequestID: '', treatment: null, actionStatus: 'none', actionText: '' }); setClarifyAnswer(''); clarifyScopeRef.current = null; setActionText(''); setCloudDraft({ phase: 'initial', question: '', reply: '' }); setCloudStatus('idle'); setCloudError(''); setCloudConfirmed(false); setHistory(false); go('classify', activeId); }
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
    const rec = recordsRef.current.find(r => r.id === recordId);
    // Old reply-origin fragments belong to an earlier round: a new round must not carry them.
    const manualPrior = (rec?.fragments || []).filter(f => (f.origin || 'original') !== 'reply' && (f.source === 'manual' || f.confirmation === 'confirmed'));
    const keyOf = (f: Fragment) => `${f.origin || 'original'}\u0000${f.text}`;
    const priorManualByKey = new Map(manualPrior.map(f => [keyOf(f), f]));
    // A classification the user already corrected must not be silently overwritten
    // by a later response for the same text.
    const cloudFragments = rawCloudFragments.map((f, index) => {
      const base = { ...f, id: `cloud-${roundId}-${index}`, source: isLocalDemo ? 'local' as const : 'cloud' as const };
      const prior = priorManualByKey.get(keyOf(f));
      if (prior && prior.type !== f.type) return { ...base, type: prior.type, source: 'manual' as const, confirmation: 'confirmed' as const, confirmed: true };
      return base;
    });
    const cloudKeys = new Set(cloudFragments.map(f => keyOf(f)));
    const manualExtras = manualPrior.filter(f => !cloudKeys.has(keyOf(f))).slice(0, Math.max(0, 6 - cloudFragments.length));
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
    // The first result is shown immediately. A follow-up question is offered as
    // an optional extra on the result screen, never a gate in front of it.
    const step: Step = 'cloudReview';
    // A new response must never wipe a classification correction or a field the
    // user wrote by hand (including a deliberate clear).
    const hadUserEdits = Boolean(rec?.resultStale || rec?.resultEdited || (rec?.resultManual && Object.keys(rec.resultManual).length));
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
      resultStale: hadUserEdits,
      resultEdited: Boolean(rec?.resultEdited),
      resultManual: rec?.resultManual,
      resultSource: isLocalDemo ? ('local' as const) : ('cloud' as const),
    });
    setCloudResult(response);
    setCloudQuestion(response.result.question || '');
    setCloudReviewBack(true);
    setFragments(mergedFragments);
    setActiveFragmentId(mergedFragments[0]?.id || '');
    setCloudRequestID(response.requestID); setCloudRoundId(roundId);
    // The reply is now stored in the round history; clear the draft.
    setClarifyAnswer(''); clarifyScopeRef.current = null;
    setChoice(null); setBasisChoice(null); setActionText(''); setHistory(false);
    go('cloudReview', recordId);
  }
  async function sendCloud() {
    // One click = one request. A second click while a request is in flight is
    // ignored instead of sending the same text twice.
    if (cloudAttemptRef.current || cloudStatus === 'sending') return;
    const recordId = activeIdRef.current; if (!recordId || !cloudConfigRef.current.configured) return;
    const rec = recordsRef.current.find(r => r.id === recordId); if (!rec) return;
    const snapshot = rec.originalText; const version = rec.version || 0; const phase = cloudDraft.phase; const question = cloudDraft.question; const reply = cloudDraft.reply;
    // initial / re-organise starts a new pending round; a follow-up stays in the record's current round.
    const roundId = phase === 'initial' ? (cloudRoundId || uid('round')) : (rec.cloudRoundID || cloudRoundId || uid('round'));
    const requestId = cloudRequestID || makeRequestId(phase === 'initial' ? 'cloud-initial' : 'cloud-followup');
    invalidateCloudAttempt();
    const config = cloudConfigRef.current;
    const configKey = [config.endpoint, config.service, config.model, config.backendAddress, config.configured].join('|');
    const controller = new AbortController();
    const attempt = { generation: ++cloudGenerationRef.current, recordId, original: snapshot, revision: version, roundId, requestID: requestId, phase, question, reply, configKey, controller, cancelled: false, timedOut: false, recordStamp: attemptRecordStamp(rec), draftStamp: cloudDraftStamp(cloudDraft) };
    cloudAttemptRef.current = attempt; cloudAbort.current = controller; setCloudStatus('sending'); setCloudError('');
    const timeoutMs = Math.max(250, Number((window as any).__LUCID_CLOUD_TIMEOUT_MS || 30000));
    const timeout = window.setTimeout(() => { attempt.timedOut = true; controller.abort(); }, timeoutMs);
    try {
      const response = await callCloud({ original: snapshot, phase, question, reply, requestID: requestId }, config, controller.signal);
      if (!isCurrentAttempt(attempt)) return;
      // Re-organising a finished record must not touch it: let a fresh draft take the result.
      const live = recordsRef.current.find(r => r.id === recordId);
      let targetId = recordId;
      if (live && (live.status === 'settled' || live.step === 'summary')) {
        const copy = createRecord(live.originalText);
        const next = [...recordsRef.current, copy]; recordsRef.current = next; setRecords(next);
        setActiveId(copy.id); activeIdRef.current = copy.id;
        setInputText(copy.originalText); inputTextRef.current = copy.originalText;
        setSelectedType(null); setFragments([]); setActiveFragmentId('');
        setSaveStatus(copy.saveStatus || 'saved');
        targetId = copy.id;
      }
      applyCloudResponse(targetId, response, phase, roundId, question, reply);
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
    // Pending round / request ids live only in this dialog session. Nothing is
    // written to the record until a valid response arrives.
    setCloudStatus('idle'); setCloudError(''); setCloudConfirmed(false); setCloudDraft({ phase: 'initial', question: '', reply: '' }); setCloudRequestID(requestID); setCloudRoundId(roundID); setSheet('cloud');
  }
  function openCloudFollowup() {
    if (!cloudQuestion || !clarifyAnswer.trim() || !activeId) return;
    const requestID = makeRequestId('cloud-followup');
    // Reuse the record's current round; only the request id is a fresh pending value.
    setCloudStatus('idle'); setCloudError(''); setCloudConfirmed(false); setCloudDraft({ phase: 'followup', question: cloudQuestion, reply: clarifyAnswer.trim() }); setCloudRequestID(requestID); setSheet('cloud');
  }
  function skipCloudFollowup() {
    if (!activeId) return;
    invalidateCloudAttempt();
    const rec = recordsRef.current.find(r => r.id === activeId); const roundId = rec?.cloudRoundID || cloudRoundId || '';
    const rounds = (rec?.rounds || []).map(r => r.id === roundId ? { ...r, skipped: true, answered: false, phase: 'followup' as const, requestID: cloudRequestID || r.requestID } : r);
    commit(activeId, { rounds, cloudQuestion: '', step: 'cloudReview' });
    setCloudQuestion(''); setCloudReviewBack(true); go('cloudReview', activeId);
  }
  function loadCase(text: string) { if (!leaveComposer()) return false; if (text.trim()) primeService(); invalidateCloudAttempt(); setSheet(null); setActiveId(null); activeIdRef.current = null; setInputText(text); inputTextRef.current = text; resetRecordScopedUi(); setSaveStatus('saved'); setScreen('input'); pushScreen('input', null); return true; }
  function openExample() { if (loadCase('我把新画发给老师，请他给点意见。老师还没有回复。我觉得他是不是嫌我画得差，有点难过。')) setToast({ text: '已填入示例，可以修改后再开始' }); }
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
    // The composer lives on both the home page and the editor, so either screen
    // counts as "still where the user started".
    const onWritingScreen = () => screenRef.current === 'input' || screenRef.current === 'home';
    const stillCurrent = () => inputOpRef.current === op && inputTextRef.current === original && activeIdRef.current === expectedId && onWritingScreen();
    if (!stillCurrent()) return;
    // Always go through the confirm-sheet path. Never silently fall back to the
    // local rule result, and never claim a cloud success the user did not get.
    openCloudInitial();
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

  return <div className={'app-viewport' + (DEMO_MODE ? ' demo' : '')}>
    <div className={DEMO_MODE ? ('phone ' + (keyboard ? 'keyboard-open' : '')) : 'app-frame'}><div className={DEMO_MODE ? 'phone-inner' : 'app-frame-inner'}>{toast && <Toast text={toast.text} undo={toast.undo} onUndo={() => { if (toast.undoAction) undoActionFromToast(); else setToast(null); }} />}
      {screen === 'home' && <Home drafts={drafts} text={inputText} setText={setText} status={saveStatus} onTogether={startTogether} onSave={saveDraftHome} onOrganize={organize} onDecision={startDecision} onMic={startVoice} onRetry={retrySave} onContinue={id => { const rec = recordsRef.current.find(r => r.id === id); if (rec) loadRecord(rec); }} onViewAll={() => go('review', null)} onExample={openExample} onNav={s => { if (!leaveComposer()) return; if (s === 'review') go('review', null); else if (s === 'account') go('account', null); }} />}
      {screen === 'input' && <InputScreen text={inputText} setText={setText} status={saveStatus} onBack={saveExit} onSave={saveExit} onOrganize={organize} onTogether={startTogether} onDecision={startDecision} onMic={startVoice} keyboard={DEMO_MODE && keyboard} setKeyboard={setKeyboard} onRetry={retrySave} />}
      {screen === 'decision' && <DecisionScreen original={decisionOriginal || inputText} options={decisionOptions} selectedId={decisionSelectedId} setSelectedId={setDecisionSelectedId} setOptions={updateDecisionOptions} loading={decisionLoading} error={decisionError} sourceLabel={decisionSourceLabel} onBack={() => go('input', activeId)} onGenerate={generateDecision} onSave={saveDecision} cloudConfigured={cloudConfig.configured} lengthError={utf16Length(decisionOriginal || inputText) > MAX_ORIGINAL_UTF16 ? '内容较长，暂时不能生成候选；仍可手动填写和保存。' : ''} />}
      {screen === 'classify' && <AnnotateScreen text={inputText} replyText={activeRecord?.rounds?.[activeRecord.rounds.length - 1]?.answer || ''} fragments={fragments} setFragments={updateFragments} onBack={() => go('input', activeId)} onContinue={continueClassify} onExamples={() => setSheet('examples')} onCloud={openCloudInitial} />}
      {screen === 'clarify' && <Clarify question={cloudQuestion || question} answer={clarifyAnswer} setAnswer={v => { setClarifyAnswer(v); clarifyScopeRef.current = (activeId || '') + '|' + (activeRecord?.cloudRoundID || ''); }} rounds={activeRecord?.rounds || []} history={history} setHistory={setHistory} onBack={() => go(cloudQuestion ? 'cloudReview' : 'classify', activeId)} onSubmit={() => cloudQuestion ? openCloudFollowup() : submitClarify(false)} onSkip={() => cloudQuestion ? skipCloudFollowup() : submitClarify(true)} />}
      {screen === 'basis' && <BasisScreen state={basisChoice} guessText={fragments.find(f => f.type === 'guess')?.text} setState={v => { setBasisChoice(v); if (activeRecord) commit(activeRecord.id, { basis: v }); }} onBack={() => go('clarify', activeId)} onContinue={() => continueBasis(basisChoice || 'unclear')} />}
      {screen === 'settle' && <Settle choice={choice} setChoice={v => { const changed = v !== choice; setChoice(v); if (changed) setActionText(v === 'action' ? (activeRecord?.suggestedAction || '') : ''); else if (v === 'action' && !actionText && activeRecord?.suggestedAction) setActionText(activeRecord.suggestedAction); if (activeId) commit(activeId, { treatment: v, step: 'settle' }); }} actionText={actionText} setActionText={setActionText} onBack={() => go(cloudReviewBack ? 'cloudReview' : activeRecord?.basis ? 'basis' : 'clarify', activeId)} onContinue={continueSettle} onSaveLater={saveLater} originalText={activeRecord?.originalText || inputText} basis={basisChoice} />}
      {screen === 'cloudReview' && activeRecord && <CloudReview record={activeRecord} onBack={() => go('classify', activeId)} onLeave={leaveCloudReview} onEditResult={() => setSheet('result')} onContinue={() => { setCloudReviewBack(true); go('settle', activeId); }} onClarify={() => go('clarify', activeId)} onReclassify={reclassifyFragment} onReorganize={isBasicResult(activeRecord) ? () => openCloudInitial() : undefined} />}
      {screen === 'summary' && activeRecord && <Summary record={activeRecord} onBack={backFromSummary} onHome={finishRecord} onAgain={againClarify} onAction={() => setSheet('action')} onUndo={() => updateAction('pending')} onEditResult={() => setSheet('result')} onNote={() => setSheet('note')} onReorganize={isBasicResult(activeRecord) ? () => openCloudInitial() : undefined} />}
      {screen === 'summary' && !activeRecord && <div className="screen"><StatusBar /><Header title="记录不存在" onBack={() => go('review', null)} /><div className="empty-state" style={{ flex: 1 }}><span className="empty-icon"><Icon name="file" size={25} /></span><h3>找不到这条记录</h3><p>它可能已删除，或链接已经失效。</p><Primary onClick={() => go('review', null)}>回到回看</Primary></div></div>}
      {screen === 'review' && <Review records={records} query={query} setQuery={setQuery} filter={filter} onSelectFilter={setFilter} onOpen={openFromReview} onNav={s => { if (s === 'home') enterHome(); if (s === 'account') { if (leaveComposer()) go('account', null); } }} initialScroll={reviewScroll} />}
      {screen === 'account' && <Account onPlus={() => go('plus', null)} onAppearance={() => setSheet('appearance')} onNav={s => { if (s === 'home') enterHome(); else if (leaveComposer()) go(s, null); }} />}
      {screen === 'plus' && <Plus onBack={() => go('account', null)} cycle={cycle} setCycle={setCycle} onBuy={buy} />}
      {voice && <VoiceSheet state={voice} transcript={voiceTranscript} onClose={cancelVoice} onFinish={finishVoice} onStop={stopVoice} onRetry={startVoice} />}
      <Sheet open={sheet === 'examples'} onClose={closeSheet} label="例子"><Examples onClose={closeSheet} /></Sheet>
      <Sheet open={sheet === 'cloud'} onClose={() => { invalidateCloudAttempt(); closeSheet(); }} label="发送确认"><CloudConfirm config={cloudConfig} text={inputText} question={cloudDraft.question} reply={cloudDraft.reply} phase={cloudDraft.phase} confirmed={cloudConfirmed} setConfirmed={setCloudConfirmed} state={cloudStatus} error={cloudError} checking={cloudLoading} onRecheck={() => { void checkCloudAvailability(true); }} onClose={() => { invalidateCloudAttempt(); closeSheet(); }} onSend={sendCloud} /></Sheet>
      <Sheet open={sheet === 'fragments'} onClose={closeSheet} label="分句结果"><FragmentsSheet fragments={fragments} setFragments={setFragments} onClose={closeSheet} onConfirm={() => { if (activeId) commit(activeId, { fragments }); setSheet(null); }} /></Sheet>
      <Sheet open={sheet === 'appearance'} onClose={closeSheet} label="外观"><Appearance mode={themeMode} setMode={setThemeMode} onClose={closeSheet} /></Sheet>
      <Sheet open={sheet === 'action'} onClose={closeSheet} label="收尾">{activeRecord && <ActionSheet record={activeRecord} onClose={closeSheet} onDone={() => markAction('done')} onCancel={() => markAction('cancelled')} />}</Sheet>
      <Sheet open={sheet === 'result'} onClose={closeSheet} label="编辑结果">{activeRecord && <ResultEditor record={activeRecord} onClose={closeSheet} onSave={(result, baseline) => {
        const manual: Record<string, string> = { ...((activeRecord.resultManual || {}) as Record<string, string>) };
        // Compare with the snapshot actually shown when the editor opened
        // (getResult), not with the raw stored object.
        (['known', 'interpretation', 'unknown', 'feeling', 'summary'] as const).forEach(k => { if ((result as any)[k] !== (baseline as any)[k]) manual[k] = String((result as any)[k] ?? ''); });
        const ok = commit(activeRecord.id, { result: { ...(activeRecord.result || emptyResult()), ...result }, resultVersion: activeRecord.resultVersion + 1, resultEdited: true, resultStale: false, resultManual: manual });
        if (!ok) return false;
        setSheet(null); setToast({ text: '结果已保存' }); return true;
      }} />}</Sheet>
      <Sheet open={sheet === 'note'} onClose={closeSheet} label="补记">{activeRecord && <NoteEditor record={activeRecord} onClose={closeSheet} onSave={text => { const ok = commit(activeRecord.id, { note: text }); if (!ok) return false; setSheet(null); setToast({ text: '补记已保存' }); return true; }} />}</Sheet>
      <Sheet open={sheet === 'purchase'} onClose={closeSheet} label="订阅"><Purchase state={pay} onClose={closeSheet} onRetry={() => { setPay('pending'); window.setTimeout(() => setPay('success'), 1100); }} onDone={() => { closeSheet(); go('account', null); }} /></Sheet>
      {analyzing && <div className="loading-overlay"><span className="spinner large" /><p>正在整理…</p></div>}
    </div></div>
    {showDev && <aside className="dev-panel"><div className="dev-brand"><span className="dev-dot" />LUCID MOBILE</div><p className="dev-note">React 交互预览 · 390 × 844</p><div className="dev-section"><label>页面</label>{screenList.map(s => <button key={s.key} className={'dev-screen ' + (screen === s.key ? 'active' : '')} onClick={() => go(s.key, s.key === 'home' ? null : activeId)}><span>{s.label}</span><small>{s.note}</small></button>)}</div><div className="dev-section"><label>主题</label><div className="theme-toggle">{(['system', 'light', 'dark'] as ThemeMode[]).map(m => <button key={m} className={themeMode === m ? 'active' : ''} onClick={() => setThemeMode(m)}>{m === 'system' ? '跟随系统' : m === 'light' ? '浅色' : '深色'}</button>)}</div></div><div className="dev-section"><label>状态演示</label><div className="dev-quick"><button onClick={() => { setScreen('plus'); setSheet('purchase'); setPay('failed'); }}>支付失败演示</button><button onClick={() => { setScreen('plus'); setSheet('purchase'); setPay('pending'); }}>支付确认中演示</button></div></div><div className="dev-section"><label>测试案例</label><div className="dev-quick"><button onClick={() => loadCase('刷到别人画得那么好，我练了这么久还是这样，可能真的没天赋。')}>A 自我评价</button><button onClick={() => loadCase('朋友一直没回我消息，是不是觉得我很烦。')}>B 人际关系</button><button onClick={() => loadCase('面试完三天没收到通知，感觉自己应该被淘汰了。')}>C 结果焦虑</button><button onClick={() => loadCase('老师通知我作业需要重新修改，周五之前提交。')}>D 明确事实</button><button onClick={() => loadCase('今天感觉很烦，什么都不想做。')}>E 纯情绪</button><button onClick={() => loadCase('朋友没回消息，老师也没有回复我的作业，我是不是哪里做错了？')}>F 多事件多推测</button><button onClick={() => loadCase('我把新画发给老师，请他给点意见。老师还没有回复。我觉得他是不是嫌我画得差，有点难过。')}>D01 老师未回复</button><button onClick={() => loadCase('老师回复说：“颜色不错，人物右手的比例需要调整。”')}>D02 老师已反馈</button><button onClick={() => loadCase('老师说我的海报有两处影响阅读，我听完挺泄气，觉得整张都没救了。')}>D03 两处反馈</button><button onClick={() => loadCase('会上同事让我补充预算依据。我不生气，也不委屈，就是有点紧张，怕自己解释不清。')}>D04 会议紧张</button></div></div><div className="dev-footer">主题偏好保存在 localStorage。语音使用浏览器真实 SpeechRecognition；无接口时明确提示改用键盘；不模拟成功。</div></aside>}
  </div>;
}
