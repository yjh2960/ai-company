import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { MockAdapter } from '../../../packages/engine/src/adapters/mock.ts';
import { AutopilotService, validateSettings } from '../src/main/autopilot.ts';
import { listMeetings, MeetingRunner, readMeetingEvents } from '../src/main/meetings.ts';
import { autopilotProgress, limitChanges, limitsToSettings, remaining } from '../src/shared/autopilotState.ts';
import type { ParticipantOptions } from '../../../packages/engine/src/participants.ts';
import type { AutopilotEvent, AutopilotSettings, Company } from '../src/shared/types.ts';

const ROLES = fileURLToPath(new URL('../../../org/roles', import.meta.url));
const settings: AutopilotSettings = { goal: 'revenue', brief: '', hours: 1, maxCycles: 2, maxCalls: 60, perMeetingCalls: 10, maxRounds: 1, minRounds: 1 };
const company: Company = {
  version: 1,
  work: '테스트 회사',
  project: tmpdir(),
  createdAt: '',
  staff: [
    { name: '의장', role: 'chair', kind: 'claude', model: 'opus', inMeetings: false, reason: '' },
    { name: 'A', role: 'developer', kind: 'codex', model: 'gpt-6-luna', inMeetings: true, reason: '' },
    { name: 'B', role: 'reviewer', kind: 'gemini', model: 'default', inMeetings: true, reason: '' },
    { name: 'PM', role: 'pm', kind: 'claude', model: 'sonnet', inMeetings: false, reason: '' },
  ],
};

const fakeParticipant = (id: string, spec: string) => ({
  id,
  name: spec,
  adapter: new MockAdapter(spec, (req) => {
    if (req.prompt.includes('"type":"state_board"')) return JSON.stringify({ type: 'state_board', consensus: true });
    if (req.prompt.includes('"type":"verdict"')) return JSON.stringify({ type: 'verdict', adopted: 'A', conclusion: 'c' });
    return JSON.stringify({ type: 'proposal', position: `${id} 안` });
  }),
});

test('자율 개선: 메인 AI가 고른 안건으로 회의를 연이어 열고, 회의는 회사 직원으로 진행되며 자율 표시가 남는다', async () => {
  const runsDir = await mkdtemp(join(tmpdir(), 'runs-'));
  const runner = new MeetingRunner({ runsDir, rolesDir: ROLES, participant: fakeParticipant });
  const specs: string[] = [];
  const planner = new MockAdapter('opus', (_r, n) => JSON.stringify({ topic: `개선 안건 ${n}`, constraints: ['제약'], why: '근거', category: '테스트' }));
  const service = new AutopilotService({ runner, runsDir, makePlanner: (spec) => (specs.push(spec), planner) });
  const events: AutopilotEvent[] = [];
  const meetingEvents: string[] = [];

  await service.start(company, settings, (e) => events.push(e), (id) => meetingEvents.push(id));
  assert.equal(service.status().running, true);
  await assert.rejects(service.start(company, settings, () => {}, () => {}), /이미 켜져/);
  await service.settle();

  assert.equal(service.status().running, false);
  assert.deepEqual(specs, ['claude:opus'], '메인 AI(의장)가 안건을 찾는다');
  assert.match(planner.calls[0]!.prompt, /실제로 돈을 버는 것/, '고른 목표(수익 찾기)가 메인 AI에게 전달된다');
  const stopped = events.at(-1)!;
  assert.equal(stopped.type, 'autopilot.stopped');
  assert.equal(stopped.reason, 'cycles');
  const list = await listMeetings(runsDir);
  assert.equal(list.filter((m) => m.origin === 'autopilot').length, 2);
  assert.deepEqual(list.map((m) => m.topic).sort(), ['개선 안건 1', '개선 안건 2']);
  assert.ok(meetingEvents.length > 0, '회의 진행 이벤트가 화면으로 간다');
});

test('자율 개선: 멈추면 진행 중인 회의도 끝나고 사유가 남는다', async () => {
  const runsDir = await mkdtemp(join(tmpdir(), 'runs-'));
  const slow = (id: string, spec: string) => {
    const p = fakeParticipant(id, spec);
    const ask = p.adapter.ask.bind(p.adapter);
    p.adapter.ask = async (req) => {
      await new Promise((r) => setTimeout(r, 150));
      return ask(req);
    };
    return p;
  };
  const runner = new MeetingRunner({ runsDir, rolesDir: ROLES, participant: slow });
  const planner = new MockAdapter('opus', () => JSON.stringify({ topic: '느린 안건', constraints: [], why: '', category: '기능' }));
  const service = new AutopilotService({ runner, runsDir, makePlanner: () => planner });
  const events: AutopilotEvent[] = [];
  await service.start(company, { ...settings, maxCycles: 5 }, (e) => events.push(e), () => {});
  await new Promise((r) => setTimeout(r, 120));
  await service.stop();
  assert.equal(service.status().running, false);
  assert.equal(runner.liveId, undefined);
  assert.equal(events.at(-1)!.reason, 'aborted');
});

test('자율 개선 설정 검증', () => {
  assert.doesNotThrow(() => validateSettings(settings));
  assert.throws(() => validateSettings({ ...settings, hours: 30 }), /0~24/);
  assert.throws(() => validateSettings({ ...settings, goal: 'x' as 'revenue' }), /목표/);
  assert.throws(() => validateSettings({ ...settings, maxCalls: 5 }), /전체 예산/);
  assert.throws(() => validateSettings({ ...settings, minRounds: 3, maxRounds: 2 }), /라운드/);
});

test('자율 모드 통제: 일시정지하면 진행 중인 회의도 멈추고, 재개하면 둘 다 이어 가며, 한도는 검증 후 바뀐다', async () => {
  const runsDir = await mkdtemp(join(tmpdir(), 'runs-'));
  const slow = (id: string, spec: string) => {
    const p = fakeParticipant(id, spec);
    const ask = p.adapter.ask.bind(p.adapter);
    p.adapter.ask = async (req) => {
      await new Promise((r) => setTimeout(r, 40));
      return ask(req);
    };
    return p;
  };
  const runner = new MeetingRunner({ runsDir, rolesDir: ROLES, participant: slow });
  const planner = new MockAdapter('opus', (_r, n) => JSON.stringify({ topic: `안건 ${n}`, constraints: [], why: '', category: '기능' }));
  const service = new AutopilotService({ runner, runsDir, makePlanner: () => planner });
  const events: AutopilotEvent[] = [];
  await assert.rejects(service.control({ type: 'pause' }), /꺼져 있습니다/);
  await service.start(company, { ...settings, maxCycles: 3 }, (e) => events.push(e), () => {});

  // 첫 회의가 열릴 때까지 기다렸다가 일시정지
  while (!runner.liveId) await new Promise((r) => setTimeout(r, 10));
  const meetingId = runner.liveId;
  await service.control({ type: 'pause' });
  assert.equal(autopilotProgress(events).paused, true);
  await assert.rejects(service.control({ type: 'adjust', limits: { perMeetingCalls: 2 } }), /4회 이상/);
  await service.control({ type: 'adjust', limits: { maxCycles: 1, hours: 2 } });
  await new Promise((r) => setTimeout(r, 100));
  await service.control({ type: 'resume' });
  await service.settle();

  const meetingEvents = (await readMeetingEvents(runsDir, meetingId)).map((e) => e.type);
  assert.ok(meetingEvents.includes('owner.paused') && meetingEvents.includes('owner.resumed'), '회의도 함께 멈췄다가 이어졌다');
  const p = autopilotProgress(events);
  assert.equal(p.running, false);
  assert.equal(p.stopReason, 'cycles', '줄인 회의 수(1)에서 멈춘다');
  assert.equal(p.cycles, 1);
  assert.deepEqual(limitsToSettings({ ...p, running: true }), { maxCycles: 1, maxCalls: 60, perMeetingCalls: 10, hours: 2 });
});

test('자율 모드 진행 상황: 마지막 실행만 세고, 남은 시간을 사람 말로 보여준다', () => {
  const at = (m: number) => new Date(Date.UTC(2026, 11, 20, 3, m)).toISOString();
  const limits = { maxCycles: 5, maxCalls: 100, perMeetingCalls: 10, until: at(120) };
  const p = autopilotProgress([
    { ts: at(0), type: 'autopilot.started', goal: 'improve', limits: { ...limits, maxCycles: 9 } },
    { ts: at(1), type: 'autopilot.stopped', reason: 'aborted' },
    { ts: at(2), type: 'autopilot.started', goal: 'revenue', limits },
    { ts: at(3), type: 'autopilot.meeting', totalCalls: 12 },
    { ts: at(4), type: 'autopilot.paused' },
    { ts: at(5), type: 'autopilot.finish_requested' },
  ]);
  assert.deepEqual([p.running, p.paused, p.finishing, p.goal, p.cycles, p.calls, p.limits?.maxCycles], [true, true, true, 'revenue', 1, 12, 5]);
  assert.equal(remaining(at(120), Date.parse(at(0))), '2시간 0분 남음');
  assert.equal(remaining(at(10), Date.parse(at(0))), '10분 남음');
  assert.match(remaining(at(0), Date.parse(at(5))), /시간 다 됨/);
});

test('한도 바꾸기 미리 보기: 바뀐 칸만 "지금 → 바꿀 값", 이미 쓴 만큼 이하로 낮추면 경고', () => {
  const prev = process.env.TZ;
  process.env.TZ = 'Asia/Seoul';
  try {
    const p = { running: true, paused: false, finishing: false, startedAt: '2026-12-20T00:00:00.000Z', cycles: 3, calls: 40, limits: { maxCycles: 6, maxCalls: 150, perMeetingCalls: 16, until: '2026-12-20T08:00:00.000Z' } };
    const now = Date.parse('2026-12-20T02:00:00.000Z');
    const same = { hours: 8, maxCycles: 6, maxCalls: 150, perMeetingCalls: 16 };
    assert.deepEqual(limitChanges(p, same, now), [], '안 바꾸면 없음');
    const up = limitChanges(p, { ...same, hours: 10, maxCalls: 200 }, now);
    assert.deepEqual(up.map((c) => c.text), ['시간 8 → 10시간 · 끝나는 시각 17:00 → 19:00', '전체 호출 150 → 200회 · 지금 40회 씀 · 160회 남음']);
    const down = limitChanges(p, { ...same, hours: 1, maxCycles: 3, perMeetingCalls: 20 }, now);
    assert.deepEqual(down.map((c) => [c.text.split(' · ')[0], Boolean(c.warn)]), [['시간 8 → 1시간', true], ['최대 회의 6 → 3회', true], ['회의당 호출 16 → 20회', false]]);
    assert.match(down[1]!.text, /이미 넘음: 지금 회의 뒤 멈춤/);
  } finally {
    if (prev === undefined) delete process.env.TZ;
    else process.env.TZ = prev;
  }
});

test('회사 프로젝트 폴더가 드라이브 전체면 자율 모드를 켜지 않는다 (엉뚱한 프로그램을 회사 일로 붙잡는다)', async () => {
  const runsDir = await mkdtemp(join(tmpdir(), 'ap-root-'));
  const runner = new MeetingRunner({ runsDir, rolesDir: ROLES, participant: fakeParticipant });
  const service = new AutopilotService({ runner, runsDir, makePlanner: () => new MockAdapter('m', () => '{}') });
  await assert.rejects(service.start({ ...company, project: 'C:\\' }, settings, () => {}, () => {}), /드라이브 전체.*첫 실행 가이드 다시 하기/);
  assert.equal(service.status().running, false);
});

test('자율 모드 웹 브라우저: 켜면 안건 고르는 메인(저장된 로그인 포함)과 회의 토론자가 쓰고, 의장(판정)은 쓰지 않는다', async () => {
  const runsDir = await mkdtemp(join(tmpdir(), 'ap-web-'));
  const login = join(runsDir, 'ai-browser-login.json');
  await writeFile(login, JSON.stringify({ cookies: [], origins: [] }));
  const given = new Map<string, ParticipantOptions['browser']>();
  const runner = new MeetingRunner({ runsDir, rolesDir: ROLES, browserServer: 'D:\\res\\browser-mcp.mjs', browserLogin: login, participant: (id, spec, opts) => (given.set(id, opts.browser), fakeParticipant(id, spec)) });
  const plannerBrowser: unknown[] = [];
  const planner = new MockAdapter('opus', () => JSON.stringify({ topic: '웹으로 찾은 안건', constraints: [], why: '근거 (https://example.com)', category: '아이디어' }));
  const service = new AutopilotService({ runner, runsDir, browser: { server: 'D:\\res\\browser-mcp.mjs', login }, makePlanner: (_spec, _project, b) => (plannerBrowser.push(b), planner) });
  const events: AutopilotEvent[] = [];
  await service.start(company, { ...settings, maxCycles: 1, browser: 'headless' }, (e) => events.push(e), () => {});
  await service.settle();
  assert.deepEqual(plannerBrowser, [{ mode: 'headless', server: 'D:\\res\\browser-mcp.mjs', login }], '안건 고르는 메인이 브라우저와 저장된 로그인을 받는다');
  assert.match(planner.calls[0]!.prompt, /# 웹 브라우저/);
  assert.equal(given.get('debater-1')?.mode, 'headless', '회의 토론자도 쓴다');
  assert.equal(given.get('chair'), undefined, '의장의 판정은 웹 없이');
  assert.equal(events.find((e) => e.type === 'autopilot.started')!.browser, 'headless');

  const plain: unknown[] = [];
  const off = new AutopilotService({ runner, runsDir, makePlanner: (_s, _p, b) => (plain.push(b), planner) });
  await off.start(company, { ...settings, maxCycles: 1 }, () => {}, () => {});
  await off.settle();
  assert.deepEqual(plain, [undefined], '끄면 메인도 브라우저 없이');
  assert.throws(() => validateSettings({ ...settings, browser: 'everywhere' as never }), /웹 브라우저 설정/);
});
