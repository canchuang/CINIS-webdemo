import type { Fragment, TypeKey } from './model';

export interface ClassificationProvider {
  id: 'local' | 'ai' | 'manual';
  configured: boolean;
  label: string;
  classify(text: string): Promise<{ fragments: Fragment[]; note?: string }>;
}

export function explainFor(type: TypeKey, text: string): string {
  if (type === 'fact') return '这段描述的是已经发生或可以核对的信息。';
  if (type === 'feeling') return '这是你真实体验到的感受，不需要证明它是否正确。';
  if (type === 'guess') return '这段包含你对原因、他人动机或结果的判断，目前还需要依据确认。';
  return '这是你可以自主决定和执行的一步。';
}

export function mismatchWarning(original: TypeKey | undefined, chosen: TypeKey): string | null {
  if (!original || original === chosen) return null;
  if (original === 'guess' && chosen === 'fact') return '这句话描述的是你对原因的判断，目前还缺少能够确认它的信息。';
  if (original === 'fact' && chosen === 'guess') return '这段原本是已发生的信息；如果你选“推测”，请把依据和还不知道的部分写下来。';
  if (chosen === 'feeling') return '感受本身不需要证明；确认这是体验，而不是对事实或他人动机的判断。';
  return null;
}

function classifyPhrase(text: string): { type: TypeKey; explanation: string; uncertain: boolean } {
  if (/还是这样|不如别人|没进步|没什么变化|练了这么久/.test(text)) {
    return { type: 'feeling', explanation: '这里包含你对自己状态的评价；评价不是客观事实，可以先标为待确认。', uncertain: true };
  }
  if (/可能|应该|是不是|觉得|以为|估计|猜|肯定|没天赋|被淘汰|觉得我很烦/.test(text)) {
    return { type: 'guess', explanation: explainFor('guess', text), uncertain: false };
  }
  if (/烦|不安|害怕|失望|焦虑|委屈|生气|开心|开心|感觉|不想做|难受/.test(text)) {
    return { type: 'feeling', explanation: explainFor('feeling', text), uncertain: false };
  }
  if (/没回|没收到|收到|通知|刷到|练了|面试|提交|老师|朋友|一直|消息|两小时|皱眉|说了|做了/.test(text)) {
    return { type: 'fact', explanation: explainFor('fact', text), uncertain: false };
  }
  if (/可以|先|试试|准备|告诉|问|安排|练习|要不要|下次/.test(text)) {
    return { type: 'action', explanation: explainFor('action', text), uncertain: false };
  }
  return { type: 'fact', explanation: '这段暂时无法可靠判断，请手动选择；也可以先标为待确认。', uncertain: true };
}

export function localClassify(text: string): Fragment[] {
  const parts: { text: string; start: number; end: number }[] = [];
  const re = /[^，,。！？!?；;\n]+[，,。！？!?；;]?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m[0].trim()) parts.push({ text: m[0].trim(), start: m.index, end: m.index + m[0].length });
  }
  if (!parts.length && text.trim()) parts.push({ text: text.trim(), start: text.indexOf(text.trim()), end: text.length });
  return parts.map((part, index) => {
    const result = classifyPhrase(part.text);
    return {
      id: 'f' + index,
      text: part.text,
      type: result.type,
      sourceStart: part.start,
      sourceEnd: part.end,
      confirmed: false,
      confirmation: result.uncertain ? 'uncertain' : 'suggested',
      explanation: result.explanation,
      suggestedType: result.type,
      source: 'local',
    } as Fragment;
  });
}

export const localRuleProvider: ClassificationProvider = {
  id: 'local',
  configured: true,
  label: '本地规则',
  async classify(text) {
    return { fragments: localClassify(text), note: '本地规则只做建议，用户可以调整或保留自己的分类。' };
  },
};

export const aiProvider: ClassificationProvider = {
  id: 'ai',
  configured: false,
  label: 'AI 分类（未配置）',
  async classify() {
    throw new Error('AIProvider 尚未配置，不会伪装 AI 成功。');
  },
};

export const manualProvider: ClassificationProvider = {
  id: 'manual',
  configured: true,
  label: '手动整理',
  async classify() {
    return { fragments: [], note: '手动模式：请自己输入或补充片段。' };
  },
};

export function providerById(id: 'local' | 'ai' | 'manual') {
  return id === 'ai' ? aiProvider : id === 'manual' ? manualProvider : localRuleProvider;
}
