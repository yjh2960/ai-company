import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { MockAdapter } from '../src/adapters/mock.ts';
import { AutopilotControl, planPrompt, REVENUE_CONSTRAINTS, runAutopilot, type AutopilotOptions, type PlannedAgenda } from '../src/autopilot.ts';
import { recentMeetings, type PastMeeting } from '../src/history.ts';

const far = new Date(Date.now() + 3600_000);

function setup(answers: string[], o: Partial<Omit<AutopilotOptions, 'recent'>> & { recent?: PastMeeting[]; meetingCalls?: number; failMeeting?: boolean } = {}) {
  const { recent, meetingCalls, failMeeting, ...rest } = o;
  const planner = new MockAdapter('opus', (_r, n) => answers[Math.min(n - 1, answers.length - 1)]!);
  const events: { type: string; [k: string]: unknown }[] = [];
  const agendas: PlannedAgenda[] = [];
  let n = 0;
  const opts: AutopilotOptions = {
    planner,
    focus: 'AI 회사 앱 만들기',
    goal: 'improve',
    readableDir: 'C:/proj',
    limits: { maxCycles: 3, maxCalls: 100, until: far, perMeetingCalls: 10 },
    runMeeting: async (agenda) => {
      agendas.push(agenda);
      if (failMeeting) throw new Error('회의 실패');
      return { id: `m${++n}`, calls: meetingCalls ?? 5, adopted: 'A' };
    },
    recent: async () => recent ?? [],
    emit: (e) => {
      events.push(e);
    },
    ...rest,
  };
  return { planner, events, agendas, opts };
}

const plan = (topic: string) => JSON.stringify({ topic, constraints: ['제약'], why: '근거', category: '기능' });

test('최대 사이클까지 안건 찾기 → 회의를 반복하고, 호출 수를 계획+회의로 센다', async () => {
  const { opts, events, agendas } = setup([plan('안건 1'), plan('안건 2'), plan('안건 3')]);
  const r = await runAutopilot(opts);
  assert.equal(r.reason, 'cycles');
  assert.equal(r.cycles, 3);
  assert.deepEqual(r.meetings, ['m1', 'm2', 'm3']);
  assert.equal(r.calls, 3 * 1 + 3 * 5);
  assert.equal(agendas[0]!.origin, 'autopilot');
  assert.equal(agendas[0]!.readableDir, 'C:/proj');
  assert.deepEqual(agendas[0]!.constraints, ['제약']);
  assert.deepEqual(events.map((e) => e.type).filter((t) => t !== 'autopilot.planning'), ['autopilot.started', 'autopilot.plan', 'autopilot.meeting', 'autopilot.plan', 'autopilot.meeting', 'autopilot.plan', 'autopilot.meeting', 'autopilot.stopped']);
});

test('호출 예산이 모자라면 새 사이클을 열지 않는다', async () => {
  const { opts } = setup([plan('a'), plan('b'), plan('c')], { limits: { maxCycles: 10, maxCalls: 14, until: far, perMeetingCalls: 6 }, meetingCalls: 6 });
  const r = await runAutopilot(opts);
  assert.equal(r.reason, 'budget');
  assert.ok(r.calls <= 14);
});

test('최근 회의와 같은 안건이면 한 번 다시 고르게 하고, 메인 AI가 멈추자고 하면 멈춘다', async () => {
  const recent: PastMeeting[] = [{ id: 'x', topic: '이미 한 안건', issues: { badJson: 0, failed: 0, unverified: 0 } }];
  const { opts, planner, events } = setup([plan('이미  한 안건'), JSON.stringify({ stop: true, reason: '충분함' })], { recent });
  const r = await runAutopilot(opts);
  assert.equal(r.reason, 'nothing-to-do');
  assert.equal(planner.calls.length, 2);
  assert.match(planner.calls[1]!.prompt, /이미 다룬 것과 겹쳐서 다시 고를 것\n- 이미  한 안건/);
  assert.ok(events.some((e) => e.type === 'autopilot.duplicate'));
});

test('연속 3번 실패하면 멈춘다 (안건 형식 오류·회의 실패)', async () => {
  const { opts, events } = setup(['형식 없음'], { limits: { maxCycles: 10, maxCalls: 100, until: far, perMeetingCalls: 10 } });
  const r = await runAutopilot(opts);
  assert.equal(r.reason, 'failures');
  assert.equal(events.filter((e) => e.type === 'autopilot.error').length, 3);

  const m = setup([plan('a'), plan('b'), plan('c'), plan('d')], { failMeeting: true, limits: { maxCycles: 10, maxCalls: 100, until: far, perMeetingCalls: 10 } });
  assert.equal((await runAutopilot(m.opts)).reason, 'failures');
});

test('시간이 지났거나 중단 신호가 오면 새 사이클을 열지 않는다', async () => {
  const past = setup([plan('a')], { limits: { maxCycles: 10, maxCalls: 100, until: new Date(0), perMeetingCalls: 10 } });
  assert.equal((await runAutopilot(past.opts)).reason, 'deadline');
  const ac = new AbortController();
  ac.abort();
  const aborted = setup([plan('a')], { signal: ac.signal });
  assert.equal((await runAutopilot(aborted.opts)).reason, 'aborted');
});

test('안건 찾기 요청에는 맡은 일, 최근 회의와 그 진행 문제, 일하는 방식 개선 선택지가 들어간다', () => {
  const p = planPrompt({ focus: '예약 웹사이트', recent: [{ id: 'x', topic: '저장 방식', adopted: 'A', conclusion: 'JSONL 유지', issues: { badJson: 2, failed: 1, unverified: 3 } }], readableDir: 'C:/proj', rejected: [], goal: 'improve' });
  assert.match(p, /예약 웹사이트/);
  assert.match(p, /- 저장 방식 → 채택 A: JSONL 유지 \[진행 문제: 형식 오류 2, 발언 실패 1, 확인 못 한 근거 3\]/);
  assert.match(p, /일하는 방식/);
  assert.match(p, /C:\/proj 안의 파일/);
  assert.match(p, /"stop":true/);
});

test('recentMeetings: 기록 폴더에서 안건·채택·진행 문제를 최근 순으로 읽는다', async () => {
  const runs = await mkdtemp(join(tmpdir(), 'runs-'));
  const write = async (id: string, lines: object[]) => {
    await mkdir(join(runs, id));
    await writeFile(join(runs, id, 'events.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n'));
  };
  await write('20261201-000000-meeting', [{ type: 'meeting.started', agenda: { topic: '옛 안건' } }]);
  await write('20261202-000000-meeting', [
    { type: 'meeting.started', agenda: { topic: '새 안건', origin: 'autopilot' } },
    { type: 'agent.bad_json' },
    { type: 'agent.failed' },
    { type: 'verdict', verdict: { adopted: 'B', conclusion: '결론', unverified: ['x', 'y'] } },
  ]);
  const r = await recentMeetings(runs, 5);
  assert.deepEqual(r.map((m) => m.topic), ['새 안건', '옛 안건']);
  assert.deepEqual(r[0]!.issues, { badJson: 1, failed: 1, unverified: 2 });
  assert.equal(r[0]!.origin, 'autopilot');
  assert.equal(r[0]!.adopted, 'B');
});

test('대표가 회의 중에 한 지시는 다음 안건 고르기에도 들어간다 (자율 모드를 다시 켜도, 최근 회의 기록에서 읽는다)', async () => {
  const runs = await mkdtemp(join(tmpdir(), 'runs-'));
  await mkdir(join(runs, '20261220-230814-meeting'));
  await writeFile(
    join(runs, '20261220-230814-meeting', 'events.jsonl'),
    [
      { type: 'meeting.started', agenda: { topic: '셀링 스튜디오 기획안 API 개선', origin: 'autopilot' } },
      { type: 'owner.instruction', text: '셀링 스튜디오 말고 인터넷 검색으로 다른 돈벌이를 찾아' },
      { type: 'owner.question', text: '근거가 뭐야?', to: 'debater-1' },
    ].map((l) => JSON.stringify(l)).join('\n'),
  );
  const recent = await recentMeetings(runs, 5);
  assert.deepEqual(recent[0]!.instructions, ['셀링 스튜디오 말고 인터넷 검색으로 다른 돈벌이를 찾아'], '지시만 (한 사람에게 한 질문은 아님)');
  const p = planPrompt({ focus: '돈 벌기', recent, rejected: [], goal: 'revenue' });
  assert.match(p, /# 대표가 최근 회의 중에 한 지시 \(최근 것 먼저\)\n- \(셀링 스튜디오 기획안 API 개선 회의 중\) 셀링 스튜디오 말고 인터넷 검색으로 다른 돈벌이를 찾아/);
  assert.match(p, /반드시 따르세요/);
  assert.match(p, /constraints에도 넣으세요/);
  assert.ok(!planPrompt({ focus: 'x', recent: [{ id: 'y', topic: 't', issues: { badJson: 0, failed: 0, unverified: 0 } }], rejected: [] }).includes('대표가 최근 회의 중에 한 지시'), '지시가 없으면 넣지 않는다');
});

test('수익 목표: 돈 버는 안건을 찾게 하고, 회의에는 수익·비용·대표 결재 제약을 붙인다', async () => {
  const p = planPrompt({ focus: 'AI 회사', recent: [], rejected: [], goal: 'revenue', brief: '초기 비용 10만원 이하' });
  assert.match(p, /실제로 돈을 버는 것/);
  assert.match(p, /# 대표 메모 \(예산·선호·피할 것\)\n초기 비용 10만원 이하/);
  assert.match(p, /채택된 아이디어가 있으면 새 아이디어보다 그 다음 단계/);
  assert.match(p, /도박, 투자·코인 매매/);
  assert.match(p, /"category":"아이디어"/);

  const { opts, agendas, events } = setup([JSON.stringify({ topic: '무엇을 팔까?', constraints: ['한국 시장'], why: '', category: '아이디어' })], {
    goal: 'revenue',
    limits: { maxCycles: 1, maxCalls: 100, until: far, perMeetingCalls: 10 },
  });
  await runAutopilot(opts);
  assert.deepEqual(agendas[0]!.constraints, ['한국 시장', ...REVENUE_CONSTRAINTS]);
  assert.equal(events[0]!.goal, 'revenue');
});

/** 이벤트를 보며 통제를 거는 자율 모드 실행 */
async function controlled(react: (type: string, control: AutopilotControl) => void, limits = { maxCycles: 3, maxCalls: 100, until: far, perMeetingCalls: 10 }) {
  const control = new AutopilotControl();
  const { opts, events, agendas } = setup([plan('a'), plan('b'), plan('c')], { limits, control });
  const order: string[] = [];
  const emit = opts.emit;
  opts.emit = (e) => {
    order.push(e.type);
    react(e.type, control);
    return emit(e);
  };
  const run = opts.runMeeting;
  opts.runMeeting = async (a, n) => {
    order.push('meeting.run');
    return run(a, n);
  };
  const result = await runAutopilot(opts);
  return { result, events, agendas, order, control };
}

test('일시정지: 재개할 때까지 회의를 열지 않는다', async () => {
  let done = false;
  const { order, result } = await controlled((type, c) => {
    if (type === 'autopilot.plan' && !done) {
      done = true;
      void c.act({ type: 'pause' });
      setTimeout(() => void c.act({ type: 'resume' }), 40);
    }
  });
  const paused = order.indexOf('autopilot.paused');
  const resumed = order.indexOf('autopilot.resumed');
  assert.ok(paused >= 0 && resumed > paused);
  assert.ok(!order.slice(paused, resumed).includes('meeting.run'), '일시정지 중에는 회의를 열지 않는다');
  assert.equal(result.reason, 'cycles');
});

test('이번 회의 뒤 멈추기: 진행 중인 회의는 끝내고 다음 사이클을 열지 않는다', async () => {
  const { result, order } = await controlled((type, c) => {
    if (type === 'autopilot.plan') void c.act({ type: 'finish' });
  });
  // 안건을 고르는 사이에 눌렀으니 회의도 열지 않는다
  assert.equal(result.reason, 'finished');
  assert.ok(!order.includes('meeting.run'));

  const after = await controlled((type, c) => {
    if (type === 'autopilot.meeting') void c.act({ type: 'finish' });
  });
  assert.equal(after.result.reason, 'finished');
  assert.equal(after.result.cycles, 1);
});

test('한도 조정: 다음 사이클부터 새 한도를 쓰고, 잘못된 값은 거절하며, 끝난 뒤에는 통제할 수 없다', async () => {
  const errors: string[] = [];
  const { result, events, control } = await controlled((type, c) => {
    if (type === 'autopilot.meeting') {
      void c.act({ type: 'adjust', limits: { maxCycles: 1 } });
      void c.act({ type: 'adjust', limits: { perMeetingCalls: 2 } }).catch((e) => errors.push(String(e)));
    }
  });
  assert.equal(result.reason, 'cycles');
  assert.equal(result.cycles, 1);
  assert.equal((events.find((e) => e.type === 'autopilot.adjusted')!.limits as { maxCycles: number }).maxCycles, 1);
  assert.match(errors.join(), /4회 이상/);
  await assert.rejects(control.act({ type: 'pause' }), /자율 모드가 꺼져 있습니다/);
});

test('자율 모드 웹 브라우저: 켜면 메인에게 웹에서 근거를 확인하고 주소를 적으라고 알리고, "인터넷 검색 못 함"을 빼며, 시작 기록에 남긴다', async () => {
  const on = planPrompt({ focus: '돈 벌기', recent: [], rejected: [], goal: 'revenue', browser: true });
  assert.match(on, /# 웹 브라우저\n당신과 회의 토론자는 browser 도구로/);
  assert.match(on, /참고한 주소를 why에 적으세요/);
  assert.ok(!on.includes('인터넷 검색, 결제'), '브라우저를 켜면 "인터넷 검색 못 함"이라고 하지 않는다');
  const off = planPrompt({ focus: '돈 벌기', recent: [], rejected: [], goal: 'revenue' });
  assert.ok(off.includes('인터넷 검색, 결제, 계정 만들기, 외부 게시는 못 함') && !off.includes('# 웹 브라우저'));
  const { opts, events } = setup([JSON.stringify({ stop: true, reason: '없음' })], { browser: 'headless' });
  await runAutopilot(opts);
  assert.equal(events.find((e) => e.type === 'autopilot.started')!.browser, 'headless');
});
