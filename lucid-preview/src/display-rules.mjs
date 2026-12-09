const meta = new Set([
'用户没有说明自己如何理解这件事。',
'用户没有说明自己如何理解对方未回复的原因。',
'目前用户尚未说明自己对这次未回复的理解，只是提供了一般回复节奏作参照。',
'先保留原样更稳妥。',
'目前确定的是，资料里还没有提及，先保留原样更稳妥。'
]);
export function shouldShowField(key, value, edited = false) {
 const text = String(value ?? '').trim();
 return Boolean(text) && (edited || !meta.has(text));
}
