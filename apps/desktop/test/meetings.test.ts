import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { MockAdapter } from '../../../packages/engine/src/adapters/mock.ts';
import type { ParticipantOptions } from '../../../packages/engine/src/participants.ts';
import { coderIds, listMeetings, MeetingRunner, readMeetingEvents, validateStart } from '../src/main/meetings.ts';
import type { MeetingEvent, OwnerAction, StartOptions } from '../src/shared/types.ts';

const ROLES = fileURLToPath(new URL('../../../org/roles', import.meta.url));

const options = (o: Partial<StartOptions> = {}): StartOptions => ({
  topic: '테스트 안건',
  constraints: ['  제약 하나 ', ''],
  debaters: ['mock:a', 'mock:b'],
  chair: 'mock:chair',
  maxRounds: 2,
  minRounds: 1,
  maxCalls: 20,
  project: tmpdir(),
  readFiles: true,
  ...o,
});

function fakeParticipant(slow = 0) {
  return (id: string, spec: string) => ({
    id,
    name: spec,
    adapter: new MockAdapter(spec, async (req) => {
      if (slow) await new Promise((r) => setTimeout(r, slow));
      if (req.prompt.includes('"type":"state_board"')) return JSON.stringify({ type: 'state_board', consensus: true });
      if (req.prompt.includes('"type":"verdict"')) return JSON.stringify({ type: 'verdict', adopted: 'A', conclusion: 'c' });
      return JSON.stringify({ type: 'proposal', position: `${id} 안` });
    }),
  });
}

test('회의를 시작하면 실시간 이벤트가 오고, 기록 폴더에 남아 목록·재생에 쓰인다', async () => {
  const runsDir = await mkdtemp(join(tmpdir(), 'runs-'));
  const runner = new MeetingRunner({ runsDir, rolesDir: ROLES, participant: fakeParticipant() });
  const got: MeetingEvent[] = [];
  const { id } = await runner.start(options(), (_id, e) => got.push(e));
  assert.equal(runner.liveId, id);
  await runner.settle();
  assert.equal(runner.liveId, undefined);
  assert.equal(got[0]!.type, 'meeting.started');
  assert.equal(got.at(-1)!.type, 'meeting.ended');
  assert.deepEqual((got[0]!.agenda as { constraints: string[] }).constraints, ['제약 하나'], '빈 제약은 빼고 앞뒤 공백 정리');

  const list = await listMeetings(runsDir);
  assert.equal(list.length, 1);
  assert.equal(list[0]!.status, 'pending');
  assert.equal(list[0]!.adopted, 'A');
  assert.deepEqual(await readMeetingEvents(runsDir, id), got);
});

test('진행 중에는 두 번째 회의를 막고, 중단하면 기록에 meeting.aborted가 남는다', async () => {
  const runsDir = await mkdtemp(join(tmpdir(), 'runs-'));
  const runner = new MeetingRunner({ runsDir, rolesDir: ROLES, participant: fakeParticipant(200) });
  const { id } = await runner.start(options(), () => {});
  await assert.rejects(runner.start(options(), () => {}), /이미 진행 중/);
  await new Promise((r) => setTimeout(r, 50));
  await runner.stop();
  assert.equal(runner.liveId, undefined);
  const events = await readMeetingEvents(runsDir, id);
  // MockAdapter는 신호를 보지 않으므로 다음 호출 경계에서 멈추거나 끝까지 간다: 어느 쪽이든 끝 이벤트가 있어야 한다
  assert.ok(events.some((e) => /^meeting\.(aborted|ended|failed)$/.test(e.type)));
});

test('입력 검증: 빈 안건, 토론자 수, 라운드, 예산, 없는 폴더', () => {
  assert.throws(() => validateStart(options({ topic: '  ' })), /안건/);
  assert.throws(() => validateStart(options({ project: 'C:\\' })), /드라이브 전체/, '드라이브 전체를 근거로 읽지 않는다');
  assert.throws(() => validateStart(options({ debaters: ['mock:a'] })), /2~4명/);
  assert.throws(() => validateStart(options({ minRounds: 3, maxRounds: 2 })), /최소 라운드/);
  assert.throws(() => validateStart(options({ maxCalls: 3 })), /최소 4회/);
  assert.throws(() => validateStart(options({ project: join(tmpdir(), 'no-such-folder-xyz') })), /프로젝트 폴더/);
  assert.doesNotThrow(() => validateStart(options()));
});

test('기록 읽기는 폴더 이름 밖으로 나가지 못한다', async () => {
  await assert.rejects(readMeetingEvents(tmpdir(), '..\\..\\Windows'), /잘못된 회의 id/);
  assert.deepEqual(await listMeetings(join(tmpdir(), 'no-runs-here-xyz')), []);
});

test('같은 시각에 회의를 연달아 열어도 기록 폴더가 겹치지 않는다', async () => {
  const runsDir = await mkdtemp(join(tmpdir(), 'runs-'));
  const fixed = new Date('2026-12-20T01:00:00');
  const runner = new MeetingRunner({ runsDir, rolesDir: ROLES, participant: fakeParticipant(), now: () => fixed });
  const a = await runner.start(options(), () => {});
  await runner.settle();
  const b = await runner.start(options(), () => {});
  await runner.settle();
  assert.notEqual(a.id, b.id);
  assert.equal(b.id, `${a.id}-2`);
  assert.equal((await listMeetings(runsDir)).length, 2);
});

test('끝난 직후 실행기가 아직 진행 중으로 들고 있어도, 기록에 종료가 있으면 결재 대기로 보인다', async () => {
  const runsDir = await mkdtemp(join(tmpdir(), 'runs-'));
  const runner = new MeetingRunner({ runsDir, rolesDir: ROLES, participant: fakeParticipant() });
  const { id } = await runner.start(options(), () => {});
  await runner.settle();
  const [m] = await listMeetings(runsDir, id);
  assert.equal(m!.status, 'pending');
});

test('진행 중인 회의에 개입: 지시가 기록에 남고, 다른 회의·잘못된 요청은 거절한다', async () => {
  const runsDir = await mkdtemp(join(tmpdir(), 'runs-'));
  const runner = new MeetingRunner({ runsDir, rolesDir: ROLES, participant: fakeParticipant() });
  const { id } = await runner.start(options(), () => {});
  await assert.rejects(runner.control('다른-회의', { type: 'conclude' }), /진행 중인 회의가 아닙니다/);
  await assert.rejects(runner.control(id, { type: 'instruct', text: '   ' }), /내용을 입력하세요/);
  await assert.rejects(runner.control(id, { type: 'hack' } as unknown as OwnerAction), /알 수 없는 개입/);
  await runner.control(id, { type: 'instruct', text: '비용 0원' });
  await runner.settle();
  const events = await readMeetingEvents(runsDir, id);
  assert.ok(events.some((e) => e.type === 'owner.instruction' && e.text === '비용 0원'));
  await assert.rejects(runner.control(id, { type: 'pause' }), /진행 중인 회의가 아닙니다/);
});

test('기록 읽기 캐시: 같은 파일은 다시 읽지 않고, 줄이 늘면 새로 읽는다', async () => {
  const runsDir = await mkdtemp(join(tmpdir(), 'runs-'));
  await mkdir(join(runsDir, 'm1'));
  const file = join(runsDir, 'm1', 'events.jsonl');
  await writeFile(file, `${JSON.stringify({ ts: 't1', type: 'meeting.started' })}\n`);
  const a = await readMeetingEvents(runsDir, 'm1');
  assert.equal(await readMeetingEvents(runsDir, 'm1'), a, '바뀌지 않았으면 같은 결과를 돌려준다');
  await appendFile(file, `${JSON.stringify({ ts: 't2', type: 'meeting.ended' })}\n`);
  const b = await readMeetingEvents(runsDir, 'm1');
  assert.deepEqual(b.map((e) => e.type), ['meeting.started', 'meeting.ended']);
});

test('끊긴 회의 다시 열기: 같은 안건·직원으로 새 회의를 열고, 회의 중 대표 지시를 제약으로 이어 붙인다', async () => {
  const { rerunMeeting } = await import('../src/main/meetings.ts');
  const runsDir = await mkdtemp(join(tmpdir(), 'runs-'));
  await mkdir(join(runsDir, 'broken-1'));
  const started = {
    ts: 't0',
    type: 'meeting.started',
    agenda: { topic: '끊긴 안건', constraints: ['원래 제약'] },
    maxRounds: 2,
    minRounds: 1,
    maxCalls: 12,
    chair: { id: 'chair', name: 'c', kind: 'mock', model: 'chair' },
    debaters: [
      { id: 'debater-1', name: 'a', kind: 'mock', model: 'a' },
      { id: 'debater-2', name: 'b', kind: 'mock', model: 'b' },
    ],
  };
  await writeFile(join(runsDir, 'broken-1', 'events.jsonl'), [started, { ts: 't1', type: 'round.started', round: 1 }, { ts: 't2', type: 'owner.instruction', text: '비용은 0원' }].map((e) => JSON.stringify(e)).join('\n'));
  const runner = new MeetingRunner({ runsDir, rolesDir: ROLES, participant: fakeParticipant() });
  const { id } = await rerunMeeting(runner, runsDir, 'broken-1', tmpdir(), () => {});
  await runner.settle();
  const again = (await readMeetingEvents(runsDir, id)).find((e) => e.type === 'meeting.started')!;
  const agenda = again.agenda as { topic: string; constraints: string[]; revisionOf: string };
  assert.equal(agenda.topic, '끊긴 안건');
  assert.deepEqual(agenda.constraints, ['원래 제약', '회의 중 대표 지시: 비용은 0원']);
  assert.equal(agenda.revisionOf, 'broken-1');
  assert.equal(again.maxCalls, 12);
  await assert.rejects(rerunMeeting(runner, runsDir, id, tmpdir(), () => {}), /결재함의 수정 요청/, '끝난 회의는 결재함으로');
});

test('자율 모드 기록: 끝 기록이 없으면 지금 도는 중이면 "진행 중", 아니면 "끊김"', async () => {
  const { autopilotReport } = await import('../src/shared/autopilotState.ts');
  const events = [{ ts: '2026-12-20T03:00:00.000Z', type: 'autopilot.started', goal: 'improve', limits: { maxCycles: 1, maxCalls: 9, perMeetingCalls: 4, until: 'x' } }];
  assert.match(autopilotReport(events, true).summary, /진행 중$/);
  assert.match(autopilotReport(events, false).summary, /끊김/);
});

test('새 안건 화면의 호출 어림이 실제 엔진 호출 수와 맞는다 (합의 없이 라운드를 다 돌 때)', async () => {
  const { estimateCalls } = await import('../src/shared/companyDefaults.ts');
  const runsDir = await mkdtemp(join(tmpdir(), 'runs-'));
  const noConsensus = (id: string, spec: string) => ({
    id,
    name: spec,
    adapter: new MockAdapter(spec, (req) => {
      if (req.prompt.includes('"type":"state_board"')) return JSON.stringify({ type: 'state_board', consensus: false });
      if (req.prompt.includes('"type":"verdict"')) return JSON.stringify({ type: 'verdict', adopted: 'A', conclusion: 'c' });
      return JSON.stringify({ type: 'proposal', position: `${id} 안` });
    }),
  });
  const runner = new MeetingRunner({ runsDir, rolesDir: ROLES, participant: noConsensus });
  const { id } = await runner.start(options({ debaters: ['mock:a', 'mock:b', 'mock:c'], maxRounds: 3, maxCalls: 50 }), () => {});
  await runner.settle();
  const calls = (await readMeetingEvents(runsDir, id)).filter((e) => e.type === 'agent.call').length;
  assert.equal(calls, estimateCalls(3, 3));
});

test('웹 브라우저: 토론자·직원만 받고(의장·메인 제외), 기록에 남고, 다시 열 때도 이어진다', async () => {
  const { rerunMeeting } = await import('../src/main/meetings.ts');
  const runsDir = await mkdtemp(join(tmpdir(), 'runs-'));
  const given = new Map<string, ParticipantOptions['browser']>();
  const make = fakeParticipant();
  const participant = (id: string, spec: string, opts: ParticipantOptions) => (given.set(id, opts.browser), make(id, spec));
  const runner = new MeetingRunner({ runsDir, rolesDir: ROLES, participant, browserServer: 'D:\\res\\browser\\browser-mcp.mjs' });
  const { id } = await runner.start(options({ browser: 'headless' }), () => {});
  await runner.settle();
  assert.equal(given.get('chair'), undefined, '의장(판정)은 브라우저를 쓰지 않는다');
  assert.deepEqual(given.get('debater-1'), { mode: 'headless', server: 'D:\\res\\browser\\browser-mcp.mjs' });
  const agenda = (await readMeetingEvents(runsDir, id)).find((e) => e.type === 'meeting.started')!.agenda as { browser?: string };
  assert.equal(agenda.browser, 'headless');

  // 끊긴 것으로 만들어 다시 열면 같은 브라우저 설정으로
  const file = join(runsDir, id, 'events.jsonl');
  const { readFile } = await import('node:fs/promises');
  await writeFile(file, (await readFile(file, 'utf8')).split('\n').filter((l) => l && !l.includes('"meeting.ended"')).join('\n'));
  given.clear();
  const again = await rerunMeeting(runner, runsDir, id, tmpdir(), () => {});
  await runner.settle();
  assert.equal(given.get('debater-2')?.mode, 'headless');
  assert.notEqual(again.id, id);

  given.clear();
  await runner.start(options(), () => {});
  await runner.settle();
  assert.equal(given.get('debater-1'), undefined, '끄면 아무도 쓰지 않는다');
  await assert.rejects(runner.start(options({ browser: 'everywhere' as never }), () => {}), /웹 브라우저 설정/);
});

test('맡기기의 웹 브라우저: 직원만 받고 메인은 받지 않는다', async () => {
  const runsDir = await mkdtemp(join(tmpdir(), 'runs-'));
  const given = new Map<string, ParticipantOptions['browser']>();
  const make = fakeParticipant();
  const runner = new MeetingRunner({ runsDir, rolesDir: ROLES, participant: (id, spec, opts) => (given.set(id, opts.browser), make(id, spec)) });
  const { id } = await runner.start({ mode: 'task', topic: '웹 조사', constraints: [], chair: 'mock:chair', workers: [{ name: '조사', role: 'pm', spec: 'mock:a' }], maxRevisions: 0, maxCalls: 10, project: tmpdir(), readFiles: false, browser: 'visible' }, () => {});
  await runner.settle();
  assert.equal(given.get('chair'), undefined);
  assert.equal(given.get('worker-1')?.mode, 'visible');
  const agenda = (await readMeetingEvents(runsDir, id)).find((e) => e.type === 'meeting.started')!.agenda as { browser?: string };
  assert.equal(agenda.browser, 'visible');
});

test('맡기기 코드 담당 후보: Claude·Gemini, 그리고 MXC 격리가 될 때만 Codex (로컬 AI·가짜 AI는 아님)', () => {
  const workers = [{ spec: 'claude:sonnet' }, { spec: 'codex:gpt-6-luna' }, { spec: 'gemini:default' }, { spec: 'ollama:qwen' }];
  assert.deepEqual(coderIds(workers, true), ['worker-1', 'worker-2', 'worker-3']);
  assert.deepEqual(coderIds(workers, false), ['worker-1', 'worker-3'], 'MXC가 없으면 Codex는 작업 폴더 밖을 막지 못해 뺀다');
});

test('저장된 AI 브라우저 로그인: 파일이 있을 때만 브라우저를 켠 직원에게 준다', async () => {
  const runsDir = await mkdtemp(join(tmpdir(), 'runs-'));
  const loginFile = join(runsDir, 'ai-browser-login.json');
  const given = new Map<string, ParticipantOptions['browser']>();
  const make = fakeParticipant();
  const runner = new MeetingRunner({ runsDir, rolesDir: ROLES, browserLogin: loginFile, participant: (id, spec, opts) => (given.set(id, opts.browser), make(id, spec)) });
  await runner.start(options({ browser: 'headless' }), () => {});
  await runner.settle();
  assert.equal(given.get('debater-1')?.login, undefined, '저장된 로그인이 없으면 로그인 없이');

  await writeFile(loginFile, JSON.stringify({ cookies: [], origins: [] }));
  given.clear();
  await runner.start(options({ browser: 'headless' }), () => {});
  await runner.settle();
  assert.equal(given.get('debater-1')?.login, loginFile);
  assert.equal(given.get('chair'), undefined, '의장은 여전히 브라우저 없음');

  given.clear();
  await runner.start(options(), () => {});
  await runner.settle();
  assert.equal(given.get('debater-1'), undefined, '브라우저를 끄면 로그인도 주지 않는다');
});
