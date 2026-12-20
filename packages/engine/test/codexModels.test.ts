import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listCodexModels, parseCodexModels } from '../src/adapters/codexModels.ts';
import { knownModel } from '../src/org.ts';
import type { RunResult } from '../src/process.ts';

const sample = JSON.stringify({
  models: [
    { slug: 'gpt-6.2-sol', visibility: 'list', priority: 3, upgrade: null },
    { slug: 'gpt-6.3-astra', visibility: 'list', priority: 1, upgrade: null },
    { slug: 'gpt-reserve', visibility: 'hide', priority: 4, upgrade: null },
    { slug: 'gpt-5.6-terra', visibility: 'list', priority: 11, upgrade: { model: 'gpt-6.1-terra', retirement_at: '2026-12-23T20:00:00Z' } },
    { slug: 'bad name; rm -rf', visibility: 'list', priority: 2 },
    { slug: 'gpt-6-luna', visibility: 'list', priority: 9 },
  ],
});

test('Codex 모델 목록: 사용자에게 보여 주는 모델만 Codex가 정한 순서로, 숨김·곧 사용이 끝나는 모델·이상한 이름은 뺀다', () => {
  assert.deepEqual(parseCodexModels(sample), ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6-luna']);
  assert.equal(parseCodexModels('codex-cli 0.174.0'), undefined, 'JSON이 아니면 못 읽은 것');
  assert.equal(parseCodexModels('{"models":[]}'), undefined, '비어 있으면 못 읽은 것 (고정 목록을 쓴다)');
  assert.equal(parseCodexModels('{"other":1}'), undefined);
});

test('Codex 모델 목록: codex debug models로 묻고(AI 호출 없음), 실패하면 undefined', async () => {
  const calls: string[][] = [];
  const ok = (async (cmd: string, args: string[]): Promise<RunResult> => (calls.push([cmd, ...args]), { code: 0, stdout: sample, stderr: '' })) as never;
  assert.deepEqual(await listCodexModels(ok), ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6-luna']);
  assert.deepEqual(calls[0], ['codex', 'debug', 'models']);
  assert.equal(await listCodexModels((async () => ({ code: 1, stdout: '', stderr: 'unknown command' })) as never), undefined);
  assert.equal(await listCodexModels((async () => { throw new Error('ENOENT'); }) as never), undefined);
});

test('저장된 회사 설정: Codex는 목록이 구독에 따라 바뀌므로 새 모델 이름도 받는다 (Claude는 정해진 목록만)', () => {
  assert.equal(knownModel('codex', 'gpt-7-nova'), true);
  assert.equal(knownModel('codex', 'bad name; rm'), false);
  assert.equal(knownModel('claude', 'gpt-7-nova'), false);
});
