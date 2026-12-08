import { createServer } from 'node:http';

const C = { fact: 'fact', feeling: 'feeling', guess: 'guess', action: 'action' };
function initialResult(original) {
  if (original.includes('我把新画发给老师')) return {
    parts: [
      { kind: C.fact, quote: '老师还没有回复', reason: '目前可核对的事件', source: 'original' },
      { kind: C.guess, quote: '他是不是嫌我画得差', reason: '对老师评价的推测', source: 'original' },
      { kind: C.feeling, quote: '有点难过', reason: '你体验到的情绪', source: 'original' },
    ], known: '老师还没有回复。', interpretation: '你担心老师可能嫌你画得差。', unknown: '老师的真实看法还不知道。', question: '你希望老师具体回应哪一部分？', summary: '目前只知道老师还没回复；老师怎么评价仍是推测。', suggestedAction: '',
  };
  if (original.includes('老师回复说')) return {
    parts: [
      { kind: C.fact, quote: '颜色不错', reason: '老师已经给出的肯定', source: 'original' },
      { kind: C.fact, quote: '人物右手的比例需要调整', reason: '老师已经指出的具体反馈', source: 'original' },
    ], known: '老师回复颜色不错，并指出人物右手比例需要调整。', interpretation: '', unknown: '没有更多未确认信息。', question: '', summary: '已有明确反馈，可以按具体一处调整。', suggestedAction: '先调整人物右手的比例。',
  };
  if (original.includes('老师说我的海报')) return {
    parts: [
      { kind: C.fact, quote: '老师说我的海报有两处影响阅读', reason: '已明确说出的反馈', source: 'original' },
      { kind: C.feeling, quote: '我听完挺泄气', reason: '你的感受', source: 'original' },
      { kind: C.guess, quote: '整张都没救了', reason: '对整体结果的推断', source: 'original' },
    ], known: '老师说海报有两处影响阅读。', interpretation: '你担心整张都没救了。', unknown: '两处反馈的具体内容还不知道。', question: '老师具体指出了哪两处反馈？', summary: '已有两处反馈的线索，但具体内容还不完整。', suggestedAction: '',
  };
  if (original.includes('会上同事让我补充预算依据')) return {
    parts: [
      { kind: C.fact, quote: '同事让我补充预算依据', reason: '会议中实际发生的事', source: 'original' },
      { kind: C.feeling, quote: '不生气，也不委屈，就是有点紧张', reason: '你明确说出的感受', source: 'original' },
      { kind: C.guess, quote: '怕自己解释不清', reason: '对可能结果的担心', source: 'original' },
    ], known: '同事让你补充预算依据。', interpretation: '你担心自己解释不清。', unknown: '还没有发生解释的结果。', question: '', summary: '已知的是会议中的请求；紧张是感受，解释不清是担心。', suggestedAction: '',
  };
  const quote = original.slice(0, Math.max(1, Math.min(12, original.length)));
  return { parts: [{ kind: C.fact, quote, reason: '当前输入中的事实片段', source: 'original' }], known: quote, interpretation: '', unknown: '其余内容还没有确认。', question: '', summary: '先保留可以确认的部分。', suggestedAction: '' };
}
function followupResult(original, reply) {
  if (original.includes('老师说我的海报')) return {
    parts: [
      { kind: C.fact, quote: '标题太小', reason: '你记得的具体反馈', source: 'reply' },
    ], known: '你记得老师提到标题太小。', interpretation: '整张海报并不是完全没救；另一处还未确认。', unknown: '另一处反馈你还没记住。', question: '', summary: '只确认了标题太小，另一处保留未知。', suggestedAction: '',
  };
  if (original.includes('我把新画发给老师')) return {
    parts: [
      { kind: C.fact, quote: reply.includes('颜色不错') ? '颜色不错' : reply.slice(0, Math.max(1, Math.min(12, reply.length))), reason: '你补充的老师反馈', source: 'reply' },
    ], known: '老师已经给出过反馈。', interpretation: '老师是否嫌你画得差仍没有确认。', unknown: '老师对画面的整体评价仍不完整。', question: '', summary: '你补充了老师的具体反馈。', suggestedAction: '',
  };
  return { parts: [{ kind: C.fact, quote: reply.slice(0, Math.max(1, Math.min(10, reply.length))), reason: '本轮补充', source: 'reply' }], known: '记录了你本轮补充的信息。', interpretation: '', unknown: '其余仍未确认。', question: '', summary: '补答已记录。', suggestedAction: '' };
}
const server = createServer(async (req, res) => {
  const delay = Number(process.env.MOCK_DELAY_MS || 0);
  if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
  const forcedStatus = Number(process.env.MOCK_STATUS || 0);
  if (forcedStatus >= 400) { res.writeHead(forcedStatus, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: forcedStatus === 429 ? 'limit_reached' : forcedStatus === 409 ? 'request_id_conflict' : 'provider_timeout' })); return; }
  if (req.url === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"status":"ok"}'); return; }
  if (req.url === '/v1/decision-options') {
    let body = ''; for await (const chunk of req) body += chunk;
    const input = JSON.parse(body);
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ requestID: input.requestID, provider: 'MockTest', model: 'mock-ui', options: [
      { text: '先按现在的方向继续，边做边看', source: 'ai', quote: '' },
      { text: '先停一下，补一个关键信息再决定', source: 'ai', quote: '' },
    ] }));
    return;
  }
  if (req.url !== '/v1/clarifications' || req.method !== 'POST') { res.writeHead(404); res.end(); return; }
  let body = ''; for await (const chunk of req) body += chunk;
  const input = JSON.parse(body);
  const result = input.phase === 'initial' ? initialResult(input.original) : followupResult(input.original, input.reply);
  const value = { requestID: input.requestID, provider: 'MockTest', model: 'mock-ui', result };
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
});
const port = Number(process.env.MOCK_PORT || 8787);
server.listen(port, '127.0.0.1', () => console.log(`mock backend http://127.0.0.1:${port}`));
