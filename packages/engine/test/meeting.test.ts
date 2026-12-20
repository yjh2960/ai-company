import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { MockAdapter } from '../src/adapters/mock.ts';
import { assignLabels, scrubNames } from '../src/anonymize.ts';
import { parseJsonObject } from '../src/json.ts';
import { runMeeting, type MeetingConfig } from '../src/meeting.ts';
import type { AskRequest, Participant } from '../src/types.ts';

const ROLES = fileURLToPath(new URL('../../../org/roles', import.meta.url));

const isRound1 = (r: AskRequest) => r.prompt.includes('1라운드(독립 답변)');
const isBoard = (r: AskRequest) => r.prompt.includes('"type":"state_board"');

function debater(id: string, secret: string, opts: { fail?: boolean; badFirst?: boolean } = {}) {
  const adapter = new MockAdapter('mock', (req, n) => {
    if (opts.fail) throw new Error('연결 실패');
    if (opts.badFirst && n === 1) return '죄송합니다, JSON을 깜빡했어요';
    if (isRound1(req))
      return JSON.stringify({ type: 'proposal', position: `${secret} — 저는 Codex이고 클로드보다 낫습니다`, reasoning: ['r'], fails_when: ['f'] });
    return '```json\n' + JSON.stringify({ type: 'rebuttal', position: `${secret} 유지`, critiques: [{ target: 'A', weakness: 'w' }] }) + '\n```';
  });
  return { participant: { id, name: `Mock ${id}`, adapter } satisfies Participant, adapter };
}

function chairMock(consensusAtRound?: number) {
  const adapter = new MockAdapter('mock', (req) => {
    if (isBoard(req)) {
      const round = Number(req.prompt.match(/최대 \d+라운드 중 (\d+)라운드/)?.[1]);
      return JSON.stringify({
        type: 'state_board',
        round,
        options: [{ id: 'A', summary: 'a' }, { id: 'B', summary: 'b' }],
        agreed: ['공통점'],
        open_issues: [{ issue: '쟁점' }],
        next_question: `질문${round}`,
        consensus: round === consensusAtRound,
      });
    }
    return JSON.stringify({
      type: 'verdict',
      options: [{ id: 'A', summary: 'a', scores: { 정확성: 8, '실현 가능성': 7, 비용: 6, 위험: 7, 근거: 8 } }],
      adopted: 'A',
      conclusion: 'A안 채택',
      strongest_dissent: 'B안 지지 의견',
      todo_draft: ['할 일 1'],
    });
  });
  return { participant: { id: 'chair', name: 'Mock 의장', adapter } satisfies Participant, adapter };
}

async function setup(overrides: Partial<MeetingConfig> & { consensusAt?: number; d1?: ReturnType<typeof debater>; d2?: ReturnType<typeof debater> } = {}) {
  const d1 = overrides.d1 ?? debater('d1', '비밀안-하나');
  const d2 = overrides.d2 ?? debater('d2', '비밀안-둘');
  const chair = chairMock(overrides.consensusAt);
  const outDir = await mkdtemp(join(tmpdir(), 'meeting-test-'));
  const result = await runMeeting({
    agenda: { topic: '테스트 안건', constraints: ['구독만 사용'] },
    chair: chair.participant,
    debaters: [d1.participant, d2.participant],
    maxRounds: 3,
    rolesDir: ROLES,
    outDir,
    random: () => 0,
    ...overrides,
  });
  const events = (await readFile(join(outDir, 'events.jsonl'), 'utf8'))
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as { type: string; [k: string]: unknown });
  return { d1, d2, chair, result, events, outDir };
}

test('최대 라운드까지 진행하고 결정 문서와 기록을 남긴다', async () => {
  const { result, events } = await setup();
  assert.equal(result.rounds, 3);
  assert.equal(result.earlyStop, false);
  assert.equal(result.calls, 3 * 2 + 3 + 1); // 토론자 발언 + 상태판 + 판정
  const doc = await readFile(result.decisionFile, 'utf8');
  assert.match(doc, /대표 결재 대기/);
  assert.match(doc, /\| A안 \| a \| 8 \| 7 \| 6 \| 7 \| 8 \| 36 \|/);
  assert.match(doc, /Mock d1/); // 판정 후 작성자 공개
  assert.equal(events[0]!.type, 'meeting.started');
  assert.equal(events.at(-1)!.type, 'meeting.ended');
});

test('1라운드는 독립 답변: 다른 토론자의 발언을 보지 못한다', async () => {
  const { d1, d2 } = await setup();
  assert.ok(!d1.adapter.calls[0]!.prompt.includes('비밀안-둘'));
  assert.ok(!d2.adapter.calls[0]!.prompt.includes('비밀안-하나'));
});

test('의장은 발언자의 회사·모델 이름을 볼 수 없다', async () => {
  const { chair } = await setup();
  for (const call of chair.adapter.calls) {
    assert.ok(!/codex|claude|클로드|Mock d/i.test(call.prompt), '의장 프롬프트에 이름이 남아 있음');
  }
  assert.ok(chair.adapter.calls[0]!.prompt.includes('[이름 삭제]'));
  assert.ok(chair.adapter.calls[0]!.prompt.includes('비밀안-하나'));
});

test('2라운드부터는 의장 상태판과 질문을 받는다', async () => {
  const { d1 } = await setup();
  assert.ok(d1.adapter.calls[1]!.prompt.includes('질문1'));
  assert.ok(d1.adapter.calls[1]!.prompt.includes('공통점'));
});

test('의장이 합의를 판단하면 조기 종료한다', async () => {
  const { result, d1, events } = await setup({ consensusAt: 1 });
  assert.equal(result.rounds, 1);
  assert.equal(result.earlyStop, true);
  assert.equal(d1.adapter.calls.length, 1);
  assert.ok(events.some((e) => e.type === 'meeting.consensus'));
});

test('형식이 틀린 응답은 한 번 다시 요청한다', async () => {
  const { result, events } = await setup({ d1: debater('d1', '비밀안-하나', { badFirst: true }), maxRounds: 1 });
  assert.ok(events.some((e) => e.type === 'agent.bad_json'));
  const statement = events.find((e) => e.type === 'statement' && e.participantId === 'd1');
  assert.ok(statement);
  assert.notEqual(statement.data, null);
  assert.equal(result.calls, 2 + 1 + 1 + 1); // 발언 2 + 재요청 1 + 상태판 + 판정
});

test('호출 예산이 모자라면 다음 라운드를 열지 않고 판정한다', async () => {
  const { result, events } = await setup({ maxCalls: 6 });
  assert.equal(result.rounds, 1);
  assert.equal(result.calls, 4);
  assert.ok(events.some((e) => e.type === 'meeting.budget_stop'));
});

test('토론자 한 명이 실패해도 회의는 계속된다', async () => {
  const { result, events } = await setup({ d2: debater('d2', 'x', { fail: true }), maxRounds: 1 });
  assert.ok(events.some((e) => e.type === 'agent.failed' && e.participantId === 'd2'));
  assert.ok(events.some((e) => e.type === 'agent.call' && e.participantId === 'd2' && e.ok === false), '실패한 호출도 기록에 남는다');
  assert.equal(events.filter((e) => e.type === 'agent.call').length, result.calls, '기록의 호출 수 = 엔진이 센 호출 수');
  assert.match(await readFile(result.decisionFile, 'utf8'), /A안 채택/);
});

test('scrubNames는 영문·한글 회사/모델 이름을 지운다', () => {
  assert.equal(scrubNames('Codex와 GPT-6 그리고 클로드, Gemini'), '[이름 삭제]와 [이름 삭제] 그리고 [이름 삭제], [이름 삭제]');
  assert.equal(scrubNames('opus 4와 sonnet'), '[이름 삭제] 4와 [이름 삭제]');
});

test('assignLabels는 참석자마다 서로 다른 안 이름을 준다', () => {
  const labels = assignLabels(['a', 'b', 'c']);
  assert.deepEqual([...labels.values()].sort(), ['A', 'B', 'C']);
});

test('parseJsonObject는 코드 블록과 앞뒤 설명을 견딘다', () => {
  assert.deepEqual(parseJsonObject('설명입니다\n```json\n{"a":1}\n```\n끝'), { a: 1 });
  assert.deepEqual(parseJsonObject('앞 {"b":[1,2]} 뒤'), { b: [1, 2] });
  assert.throws(() => parseJsonObject('없음'));
});
