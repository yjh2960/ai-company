import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { MockAdapter } from '../src/adapters/mock.ts';
import type { MeetingEvent } from '../src/eventlog.ts';
import { MeetingControl, runMeeting, type MeetingConfig } from '../src/meeting.ts';
import type { AskRequest } from '../src/types.ts';

const ROLES = fileURLToPath(new URL('../../../org/roles', import.meta.url));
const isBoard = (r: AskRequest) => r.prompt.includes('"type":"state_board"');
const isVerdict = (r: AskRequest) => r.prompt.includes('"type":"verdict"');
const isQuestion = (r: AskRequest) => r.prompt.includes('"type":"answer"');

function debater(id: string) {
  return {
    id,
    name: `Mock ${id}`,
    adapter: new MockAdapter('mock', (req) =>
      isQuestion(req) ? JSON.stringify({ type: 'answer', answer: `${id}의 답` }) : JSON.stringify({ type: 'proposal', position: `${id} 안` }),
    ),
  };
}

function chair(consensusAtRound?: number, onVerdict?: () => void) {
  return {
    id: 'chair',
    name: 'Mock 의장',
    adapter: new MockAdapter('mock', (req) => {
      if (isBoard(req)) {
        const round = Number(req.prompt.match(/최대 \d+라운드 중 (\d+)라운드/)?.[1]);
        return JSON.stringify({ type: 'state_board', round, consensus: round === consensusAtRound });
      }
      if (isVerdict(req)) onVerdict?.();
      return JSON.stringify({ type: 'verdict', adopted: 'A', conclusion: '결론' });
    }),
  };
}

/** onEvent에서 개입을 걸 수 있게 control과 이벤트 목록을 넘긴다 */
async function run(react: (e: MeetingEvent, control: MeetingControl) => void, overrides: Partial<MeetingConfig> = {}) {
  const control = new MeetingControl();
  const d1 = debater('d1');
  const d2 = debater('d2');
  const ch = (overrides.chair as ReturnType<typeof chair>) ?? chair();
  const outDir = await mkdtemp(join(tmpdir(), 'control-test-'));
  const errors: string[] = [];
  const result = await runMeeting({
    agenda: { topic: '안건', constraints: [] },
    chair: ch,
    debaters: [d1, d2],
    maxRounds: 2,
    rolesDir: ROLES,
    outDir,
    random: () => 0,
    control,
    onEvent: (e) => react(e, { act: (a) => control.act(a).catch((err) => void errors.push(String(err))) } as MeetingControl),
    ...overrides,
  });
  const events = (await readFile(join(outDir, 'events.jsonl'), 'utf8'))
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as MeetingEvent);
  const decision = await readFile(result.decisionFile, 'utf8');
  return { result, events, decision, d1, d2, ch, errors, control };
}

const once = () => {
  let done = false;
  return (cond: boolean) => {
    if (!cond || done) return false;
    done = true;
    return true;
  };
};

test('지시: 보낸 뒤의 발언·상태판·판정 요청에 들어가고, 결정 문서에도 남는다', async () => {
  const first = once();
  const { events, d1, ch, decision } = await run((e, c) => {
    if (first(e.type === 'statement')) void c.act({ type: 'instruct', text: '비용을 0원으로 맞출 것' });
  });
  const i = events.findIndex((e) => e.type === 'owner.instruction');
  assert.equal(events[i]!.text, '비용을 0원으로 맞출 것');
  assert.equal(events[i]!.round, 1);
  const round2 = d1.adapter.calls.find((c) => c.prompt.includes('2라운드(반박·보완)'))!;
  assert.match(round2.prompt, /# 회의 중 대표 지시 \(제약과 똑같이 따르세요\)\n- 비용을 0원으로 맞출 것/);
  assert.ok(ch.adapter.calls.some((c) => isVerdict(c) && c.prompt.includes('비용을 0원으로 맞출 것')));
  assert.match(decision, /## 회의 중 대표 지시\n- 비용을 0원으로 맞출 것/);
});

test('@질문: 그 토론자가 바로 답하고, 문답은 그 토론자에게만 이어지며 의장에게는 가지 않는다', async () => {
  const first = once();
  const { events, d1, d2, ch } = await run((e, c) => {
    if (first(e.type === 'statement')) void c.act({ type: 'ask', to: 'd1', text: '비용은 얼마인가요?' });
  });
  const q = events.find((e) => e.type === 'owner.question')!;
  const a = events.find((e) => e.type === 'owner.answer')!;
  assert.deepEqual([q.to, q.text], ['d1', '비용은 얼마인가요?']);
  assert.deepEqual([a.from, a.text], ['d1', 'd1의 답']);
  assert.ok(events.indexOf(a) < events.findIndex((e) => e.type === 'meeting.ended'));
  const r2 = (d: typeof d1) => d.adapter.calls.find((c) => c.prompt.includes('2라운드(반박·보완)'))!.prompt;
  assert.match(r2(d1), /대표 질문: 비용은 얼마인가요\?\n {2}당신의 답: d1의 답/);
  assert.doesNotMatch(r2(d2), /비용은 얼마인가요/);
  assert.ok(ch.adapter.calls.every((c) => !c.prompt.includes('비용은 얼마인가요')));
  const call = events.find((e) => e.type === 'agent.call' && e.purpose === 'owner_question')!;
  assert.equal(call.participantId, 'd1');
});

test('라운드 추가: 최대 라운드가 늘고, 의장이 합의라고 해도 한 라운드는 더 한다', async () => {
  const first = once();
  const { result, events } = await run(
    (e, c) => {
      if (first(e.type === 'round.started')) void c.act({ type: 'add_round' });
    },
    { maxRounds: 1, chair: chair(1) },
  );
  assert.equal(result.rounds, 2);
  assert.deepEqual(
    events.filter((e) => e.type === 'owner.round_added').map((e) => [e.maxRounds, e.minRounds]),
    [[2, 2]],
  );
});

test('지금 결론: 이번 라운드까지 듣고 판정으로 가며, 결정 문서에 이유가 남는다', async () => {
  const first = once();
  const { result, events, decision } = await run(
    (e, c) => {
      if (first(e.type === 'statement')) void c.act({ type: 'conclude' });
    },
    { maxRounds: 3 },
  );
  assert.equal(result.rounds, 1);
  assert.equal(result.earlyStop, true);
  assert.ok(events.some((e) => e.type === 'owner.conclude'));
  assert.match(decision, /라운드: 1 \/ 3 \(대표 지시로 조기 결론\)/);
});

test('일시정지: 재개할 때까지 새 AI 호출을 시작하지 않는다', async () => {
  const first = once();
  const { events } = await run((e, c) => {
    if (first(e.type === 'round.started')) {
      void c.act({ type: 'pause' });
      setTimeout(() => void c.act({ type: 'resume' }), 60);
    }
  });
  const types = events.map((e) => e.type);
  const paused = types.indexOf('owner.paused');
  const resumed = types.indexOf('owner.resumed');
  assert.ok(paused >= 0 && resumed > paused);
  assert.ok(!types.slice(paused, resumed).includes('agent.call'), '일시정지 중에는 호출이 없다');
  assert.equal(types.at(-1), 'meeting.ended');
});

test('판정 중에는 지시·라운드 추가를 받지 않고, 끝난 회의에는 개입할 수 없다', async () => {
  let control: MeetingControl | undefined;
  const rejected: string[] = [];
  const ch = chair(undefined, () => {
    void control!.act({ type: 'instruct', text: '늦은 지시' }).catch((e) => rejected.push(String(e)));
  });
  const res = await run(
    (e, c) => {
      void e;
      void c;
    },
    { chair: ch, control: (control = new MeetingControl()) },
  );
  assert.match(rejected.join(), /의장이 이미 판정 중입니다/);
  assert.ok(!res.events.some((e) => e.type === 'owner.instruction'));
  await assert.rejects(control.act({ type: 'conclude' }), /진행 중인 회의가 없습니다/);
});

test('일시정지 중에 중단하면 기다리지 않고 meeting.aborted로 끝난다', async () => {
  const control = new MeetingControl();
  const ac = new AbortController();
  const outDir = await mkdtemp(join(tmpdir(), 'control-test-'));
  const events: string[] = [];
  const first = once();
  await assert.rejects(
    runMeeting({
      agenda: { topic: '안건', constraints: [] },
      chair: chair(),
      debaters: [debater('d1'), debater('d2')],
      maxRounds: 2,
      rolesDir: ROLES,
      outDir,
      control,
      signal: ac.signal,
      onEvent: (e) => {
        events.push(e.type);
        if (first(e.type === 'round.started')) {
          void control.act({ type: 'pause' });
          setTimeout(() => ac.abort(), 30);
        }
      },
    }),
    /중단됨/,
  );
  assert.equal(events.at(-1), 'meeting.aborted');
  assert.ok(!events.includes('agent.call'));
});
