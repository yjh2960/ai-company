import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listLocalModels, LocalAdapter, stripThinking } from '../src/adapters/local.ts';
import { makeAdapter } from '../src/participants.ts';
import { knownModel } from '../src/org.ts';

function fakeFetch(handler: (url: string, init?: RequestInit) => { status?: number; body: unknown }) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const impl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const r = handler(url, init);
    return new Response(typeof r.body === 'string' ? r.body : JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as typeof fetch;
  return { impl, calls };
}

test('로컬 서버의 모델 목록을 읽는다 (OpenAI 호환 /v1/models)', async () => {
  const f = fakeFetch(() => ({ body: { data: [{ id: 'qwen3:14b' }, { id: 'llama3.3' }] } }));
  assert.deepEqual(await listLocalModels('ollama', { fetchImpl: f.impl }), ['qwen3:14b', 'llama3.3']);
  assert.equal(f.calls[0]!.url, 'http://127.0.0.1:11434/v1/models');
  await assert.rejects(listLocalModels('lmstudio', { fetchImpl: fakeFetch(() => ({ status: 500, body: 'x' })).impl }), /LM Studio 응답 500/);
});

test('로컬 AI에게 묻기: 시스템·사용자 메시지를 보내고, 파일 도구가 없다고 알려준다', async () => {
  const f = fakeFetch(() => ({ body: { choices: [{ message: { content: '{"position":"p"}' } }], usage: { prompt_tokens: 10, completion_tokens: 3 } } }));
  const a = new LocalAdapter('ollama', 'qwen3:14b', { fetchImpl: f.impl });
  const r = await a.ask({ system: 'SYS', prompt: 'Q' });
  assert.equal(r.text, '{"position":"p"}');
  assert.deepEqual(r.usage, { inputTokens: 10, outputTokens: 3 });
  const sent = JSON.parse(String(f.calls[0]!.init!.body));
  assert.equal(f.calls[0]!.url, 'http://127.0.0.1:11434/v1/chat/completions');
  assert.equal(sent.model, 'qwen3:14b');
  assert.equal(sent.stream, false);
  assert.match(sent.messages[0].content, /^SYS[\s\S]*파일을 읽는 도구가 없습니다/);
  assert.equal(sent.messages[1].content, 'Q');
  await assert.rejects(new LocalAdapter('ollama', 'm', { fetchImpl: fakeFetch(() => ({ status: 404, body: 'model not found' })).impl }).ask({ system: '', prompt: '' }), /Ollama 오류 404: model not found/);
});

test('"ollama:qwen3:14b"처럼 이름에 콜론이 있는 로컬 모델도 만든다', () => {
  const a = makeAdapter('ollama:qwen3:14b', { cwd: '.', timeoutMs: 1000, readFiles: true });
  assert.equal(a.kind, 'ollama');
  assert.equal(a.model, 'qwen3:14b');
  assert.equal(knownModel('ollama', 'qwen3:14b'), true);
  assert.equal(knownModel('ollama', 'bad name; rm'), false);
  assert.equal(knownModel('claude', 'gpt-9'), false);
});

test('Strata는 기본 주소 127.0.0.1:8080으로 붙고, 추론 모델의 <think> 부분은 답에서 뺀다', async () => {
  const f = fakeFetch((url) =>
    url.endsWith('/models')
      ? { body: { data: [{ id: 'qwen3.8-flash-next' }] } }
      : { body: { choices: [{ message: { content: '<think>{괄호가 있는 생각}</think>\n{"position":"p"}' } }] } },
  );
  assert.deepEqual(await listLocalModels('strata', { fetchImpl: f.impl }), ['qwen3.8-flash-next']);
  assert.equal(f.calls[0]!.url, 'http://127.0.0.1:8080/v1/models');
  const r = await new LocalAdapter('strata', 'qwen3.8-flash-next', { fetchImpl: f.impl }).ask({ system: '', prompt: 'Q' });
  assert.equal(r.text, '{"position":"p"}');
  assert.equal(f.calls[1]!.url, 'http://127.0.0.1:8080/v1/chat/completions');
  assert.ok(knownModel('strata', 'qwen3.8-flash-next'));
  assert.equal(stripThinking('앞부분 생각만 있고 여는 태그 없음</think>답'), '답');
});
