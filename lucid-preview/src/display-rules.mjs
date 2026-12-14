// Display-only rules for the summary cards.
//
// These helpers never rewrite storage and never change what was saved: they
// decide *whether a field is worth showing*. They are intentionally narrow:
// - whole-string allowlists (a real sentence is never partially deleted)
// - an explicit filler list for the summary card
// A user-edited result is exempt (see `shouldShowField`), so hand-written text
// is always shown as written.

const NBSP = /\u00a0/g;

export function normalizeField(value) {
  const text = String(value == null ? '' : value).replace(NBSP, ' ').trim();
  if (!text) return '';
  return text
    .replace(/^[\u201c\u201d"'`]+/, '')
    .replace(/[\u201c\u201d"'`]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Whole-string patterns: the field is pure commentary about the user, the
// material or the process, so there is nothing for the reader to use.
const META_PATTERNS = [
  /^(用户|你)(目前|现在)?(并|也)?(没有|未|没)(说明|提及|提供|明确|表达|交代)[^。！？]{0,30}[。！？]?$/,
  /^(用户|你)(目前|现在)?(还|并)?(没有|未|没)(说明|提及|表达)[^。！？]{0,20}(感受|想法|理解|看法)[^。！？]{0,10}[。！？]?$/,
  /^(用户|你)(的)?(感受|想法|理解|看法)(还|并)?(没有|未|没)(说明|提及|表达)[^。！？]{0,30}[。！？]?$/,
  /^(目前|当前)?(的)?(资料|信息|原文|内容)(中|里)?(还|仍)?(没有|未|没)(提及|提到|提供|说明|出现)[^。！？]{0,30}[。！？]?$/,
  /^(从|根据)(原文|当前|现有)(的)?(信息|内容|资料)?(来看|看)?[，,]?(还)?(无法|不能|没有)(确定|判断|说明|得知)[^。！？]{0,30}[。！？]?$/,
  /^(目前|当前)?(还|仍)?(无法|不能)(从|根据)?(原文|信息|资料)?(确定|判断|得知)[^。！？]{0,30}[。！？]?$/,
  /^(目前|现在|当前)?(的)?(信息|资料|原文)?(还|仍)?(无法|不能|不)(确定|判断|得知)[^。！？]{0,20}[。！？]?$/,
  /^(以上|这些)?(内容|信息)?(由|是|为)(模型|系统|AI|程序)(生成|整理|推测)[^。！？]{0,30}[。！？]?$/,
  /^(先|暂时)?(就)?保留原样(更稳妥|即可|比较好)?[。！？]?$/,
  /^(目前|现在)?(还|仍)?(不|无法)确定[。！？]?$/,
];

// Exact sentences that were already accepted on the released summary build.
// Kept as a fixed list so behaviour matches what users saw in production.
const ACCEPTED_META = new Set([
  '用户没有说明自己如何理解这件事。',
  '用户没有说明自己如何理解对方未回复的原因。',
  '目前用户尚未说明自己对这次未回复的理解，只是提供了一般回复节奏作参照。',
  '先保留原样更稳妥。',
  '目前确定的是，资料里还没有提及，先保留原样更稳妥。',
]);

// A commentary-shaped sentence that also carries a contrast clause is a mixed
// sentence: it contains a concrete fact, so it must not be hidden as a whole.
// e.g. "资料里还没有提及对方的想法，但对方明确拒绝了。"
const CONTRAST_CLAUSE = /(?:但|但是|却|可是|然而|不过)/;

export function isMetaCommentary(value) {
  const text = normalizeField(value);
  if (!text) return false;
  if (ACCEPTED_META.has(text)) return true;
  if (CONTRAST_CLAUSE.test(text)) return false;
  return META_PATTERNS.some(re => re.test(text));
}

// Summary-only filler tokens. If the summary is made of nothing but these
// tokens plus particles, it carries no answer and is treated as absent.
const SUMMARY_FILLER = [
  '目前确定的是', '目前可以确定的是', '目前来看', '现在看来', '总的来说', '总体来说',
  '需要注意的是', '值得一提的是', '简单来说', '换句话说',
  '资料里还没有提及', '资料中还没有提及', '资料里没有提及', '资料中没有提及',
  '原文里还没有提及', '原文中没有提及', '还没有提及', '尚未提及', '没有提及',
  '先保留原样', '保留原样', '更稳妥', '更合适', '比较好',
  '暂时无法判断', '无法判断', '暂不确定', '目前还不确定', '还不确定',
  '继续观察', '再等等看', '还需要', '需要',
];

export function isSummaryOnlyFiller(value) {
  let rest = normalizeField(value);
  if (!rest) return false;
  for (const token of SUMMARY_FILLER) rest = rest.split(token).join('');
  rest = rest.replace(/[，,。！？；;、：:\s]/g, '');
  rest = rest.replace(/[的是了也就都还再先要]/g, '');
  return rest.length === 0;
}

export function shouldShowField(key, value, edited = false) {
  const text = normalizeField(value);
  if (!text) return false;
  // Hand-edited results are shown exactly as the user wrote them.
  if (edited) return true;
  if (isMetaCommentary(text)) return false;
  if (key === 'summary' && isSummaryOnlyFiller(text)) return false;
  return true;
}

// Neutral line used when a summary cannot say anything useful.
// It never infers a conclusion from the original text.
export const NEUTRAL_SUMMARY = '已保存，想继续时再回来。';