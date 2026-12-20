import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { activity, buildView, liveMeetingId, ownerCan, parseMention, pauseToggle, runningNow, stages, taskActivity, visibleInGroup, waitingAnswers, waitingDebaters, windowTitle } from '../src/shared/meetingState.ts';
import type { MeetingEvent } from '../src/shared/types.ts';

const sample = JSON.parse(readFileSync(new URL('../src/renderer/fixtures/sample-meeting.json', import.meta.url), 'utf8')) as MeetingEvent[];

test('실제 회의 기록을 다시 쌓으면 라운드·발언·판정이 그대로 나온다', () => {
  const v = buildView(sample);
  assert.equal(v.phase, 'ended');
  assert.equal(v.debaters.length, 3);
  assert.equal(v.rounds.length, 2);
  assert.equal(v.rounds[0]!.statements.filter((s) => s.failed).length, 1, '1라운드 Gemini 실패도 남는다');
  assert.equal(v.rounds[1]!.statements.length, 3);
  assert.ok(v.rounds.every((r) => r.board));
  assert.equal(v.verdict?.adopted, '절충');
  assert.ok((v.verdict?.verified?.length ?? 0) > 0);
  // 이 기록은 실패한 호출을 남기기 전에 만들어져 엔진이 센 9회 중 성공한 8회만 있다
  assert.equal(v.calls, 8);
  assert.equal(activity(v).kind, 'done');
});

test('진행 중: 아직 말하지 않은 토론자 → 의장 정리 → 다음 라운드 → 판정 순으로 상태가 바뀐다', () => {
  const upto = (pred: (e: MeetingEvent, i: number) => boolean) => buildView(sample.slice(0, sample.findIndex(pred) + 1));

  const r1 = upto((e) => e.type === 'round.started');
  assert.equal(activity(r1).kind, 'debaters');
  assert.equal(waitingDebaters(r1).length, 3);

  const firstStatement = upto((e) => e.type === 'statement');
  assert.equal(waitingDebaters(firstStatement).length, 2);

  const beforeBoard = buildView(sample.slice(0, sample.findIndex((e) => e.type === 'board')));
  assert.equal(activity(beforeBoard).kind, 'board');

  const afterBoard1 = upto((e) => e.type === 'board');
  assert.deepEqual(activity(afterBoard1), { kind: 'next-round', round: 2 }, '최소 2라운드라 다음 라운드로');

  const afterBoard2 = upto((e, i) => e.type === 'board' && i > sample.findIndex((x) => x.type === 'board'));
  assert.equal(activity(afterBoard2).kind, 'verdict');
});

test('진행 단계 줄: 합의로 건너뛴 라운드는 skipped, 판정 뒤에는 대표 결재가 현재 단계', () => {
  const steps = stages(buildView(sample));
  const states = steps.map((s) => `${s.key}${s.round ?? ''}:${s.state}`);
  assert.deepEqual(states, ['submit:done', 'round1:done', 'round2:done', 'round3:skipped', 'verdict:done', 'approve:now']);
});

test('중단·실패 이벤트가 상태에 반영된다', () => {
  const started = sample.slice(0, 3);
  assert.equal(buildView([...started, { ts: 't', type: 'meeting.aborted' }]).phase, 'aborted');
  const failed = buildView([...started, { ts: 't', type: 'meeting.failed', error: 'boom' }]);
  assert.equal(failed.phase, 'failed');
  assert.equal(failed.error, 'boom');
});

test('대표 개입: 지시·질문·답은 그때 라운드에 붙고, 라운드 추가·지금 결론·일시정지가 상태를 바꾼다', () => {
  const at = (n: number) => `2026-12-20T03:00:${String(n).padStart(2, '0')}.000Z`;
  const started = sample.find((e) => e.type === 'meeting.started')!;
  const debater = (started.debaters as { id: string }[])[0]!.id;
  const events: MeetingEvent[] = [
    { ...started, ts: at(0), maxRounds: 2, minRounds: 1 },
    { ts: at(1), type: 'owner.instruction', text: '시작 전 지시', round: 0 },
    { ts: at(2), type: 'round.started', round: 1 },
    { ts: at(3), type: 'owner.question', to: debater, text: '비용은?', round: 1 },
    { ts: at(4), type: 'owner.paused', round: 1 },
  ];
  let v = buildView(events);
  assert.deepEqual(
    v.owner.map((m) => [m.kind, m.round]),
    [['instruction', 1], ['question', 1], ['paused', 1]],
  );
  assert.equal(v.paused, true);
  assert.deepEqual(waitingAnswers(v), [debater]);
  assert.deepEqual(ownerCan(v), { talk: true, addRound: true, conclude: true, pause: true });

  v = buildView([
    ...events,
    { ts: at(5), type: 'owner.resumed', round: 1 },
    { ts: at(6), type: 'owner.answer', from: debater, question: '비용은?', text: '0원' },
    { ts: at(7), type: 'owner.round_added', maxRounds: 3, minRounds: 2 },
    { ts: at(8), type: 'owner.conclude', round: 1 },
  ]);
  assert.equal(v.paused, false);
  assert.deepEqual(waitingAnswers(v), []);
  assert.equal(v.maxRounds, 3);
  assert.equal(v.minRounds, 2);
  assert.equal(v.concludeRequested, true);
  assert.equal(ownerCan(v).conclude, false, '이미 결론을 요청했다');
  assert.equal(stages(v).filter((s) => s.key === 'round').length, 3, '단계 줄에 늘어난 라운드가 보인다');

  const judged = buildView([...events, { ts: at(9), type: 'verdict', verdict: { adopted: 'A' } }]);
  assert.deepEqual(ownerCan(judged), { talk: false, addRound: false, conclude: false, pause: true });
  const ended = buildView([...events, { ts: at(9), type: 'meeting.ended' }]);
  assert.equal(ended.paused, false);
  assert.equal(ownerCan(ended).pause, false);
});

test('@이름 으로 한 토론자에게 질문: 이름 첫 단어·종류로 찾고, 겹치거나 없으면 찾지 못했다고 알린다', () => {
  const ds = [
    { id: 'd1', name: 'Claude (sonnet)', kind: 'claude' },
    { id: 'd2', name: 'Codex (gpt-6-luna)', kind: 'codex' },
    { id: 'd3', name: 'Claude (haiku)', kind: 'claude' },
  ];
  assert.deepEqual(parseMention('@codex 비용은?', ds), { to: 'd2', body: '비용은?' });
  assert.deepEqual(parseMention('@Claude(haiku) 근거는?', ds), { to: 'd3', body: '근거는?' });
  assert.deepEqual(parseMention('@claude 누구?', ds), { body: '@claude 누구?', unknown: 'claude' });
  assert.deepEqual(parseMention('그냥 지시', ds), { body: '그냥 지시' });
});

test('목록 접기: 접는 묶음은 최근 n개만, 고른 회의는 접혀도 보이고, 찾는 중이거나 펼치면 전부', () => {
  const all = Array.from({ length: 9 }, (_, i) => ({ id: `m${i}` }));
  assert.deepEqual(visibleInGroup(all, { fold: true, limit: 6 }).map((m) => m.id), ['m0', 'm1', 'm2', 'm3', 'm4', 'm5']);
  assert.deepEqual(visibleInGroup(all, { fold: true, limit: 6, selected: 'm8' }).map((m) => m.id).at(-1), 'm8');
  assert.equal(visibleInGroup(all, { fold: true, open: true, limit: 6 }).length, 9);
  assert.equal(visibleInGroup(all, { fold: true, searching: true, limit: 6 }).length, 9);
  assert.equal(visibleInGroup(all, { fold: false, limit: 6 }).length, 9, '결재 대기는 접지 않는다');
});

test('메뉴 표시: 진행 중 회의(멈춤 포함)가 자율 모드보다 먼저, 아무것도 없으면 표시 안 함', () => {
  const ev = (type: string) => ({ type, at: '2026-12-20T00:00:00.000Z' }) as never;
  const live = { m1: [ev('meeting.started'), ev('owner.paused')], m0: [ev('meeting.started'), ev('meeting.ended')] };
  assert.equal(liveMeetingId([], live), 'm1', '끝난 회의는 진행 중이 아니다');
  assert.deepEqual(runningNow({ liveId: 'm1', liveEvents: live.m1, autopilot: { running: true, paused: false } }), { label: '회의 멈춤', paused: true });
  assert.deepEqual(runningNow({ liveId: 'm1', liveEvents: [...live.m1, ev('owner.resumed')], autopilot: { running: false, paused: false } }), { label: '회의 중', paused: false });
  assert.deepEqual(runningNow({ autopilot: { running: true, paused: true } }), { label: '자율 멈춤', paused: true });
  assert.equal(runningNow({ autopilot: { running: false, paused: false } }), null);
});

test('창 제목: 결재 대기와 돌고 있는 일을 붙이고, 없으면 앱 이름만', () => {
  assert.equal(windowTitle(0, null), 'AI 회사');
  assert.equal(windowTitle(7, null), 'AI 회사 · 결재 7');
  assert.equal(windowTitle(2, { label: '회의 멈춤' }), 'AI 회사 · 결재 2 · 회의 멈춤');
});

test('Ctrl+Shift+P 멈춤·재개: 자율 모드가 돌면 자율 모드를, 아니면 진행 중 회의를, 둘 다 없으면 없음', () => {
  const ev = (type: string) => ({ type, at: '2026-12-20T00:00:00.000Z' }) as never;
  const off = { running: false, paused: false };
  assert.equal(pauseToggle({ autopilot: off }), null);
  assert.deepEqual(pauseToggle({ liveId: 'm1', liveEvents: [ev('meeting.started')], autopilot: off }), { target: 'meeting', id: 'm1', action: 'pause' });
  assert.deepEqual(pauseToggle({ liveId: 'm1', liveEvents: [ev('meeting.started'), ev('owner.paused')], autopilot: off }), { target: 'meeting', id: 'm1', action: 'resume' });
  assert.deepEqual(pauseToggle({ liveId: 'm1', liveEvents: [ev('owner.paused')], autopilot: { running: true, paused: false } }), { target: 'autopilot', action: 'pause' }, '자율 모드가 회의까지 함께 멈춘다');
  assert.deepEqual(pauseToggle({ autopilot: { running: true, paused: true } }), { target: 'autopilot', action: 'resume' });
});

test('맡기기 기록 읽기: 지시 → 직원 결과 → 메인 검토(다시) → 다시 낸 결과 → 보고, 지금 누구를 기다리는지', () => {
  const at = (n: number) => `2026-12-20T00:00:${String(n).padStart(2, '0')}.000Z`;
  const ev = [
    { ts: at(0), type: 'meeting.started', agenda: { topic: '문구 점검', constraints: [], mode: 'task' }, maxRounds: 3, chair: { id: 'chair', name: '메인', kind: 'claude', model: 'opus' }, debaters: [{ id: 'worker-1', name: 'Claude', kind: 'claude', model: 'sonnet', role: 'developer' }, { id: 'worker-2', name: 'Gemini', kind: 'gemini', model: 'default', role: 'reviewer' }], labels: {} },
  ] as never[] as { ts: string; type: string; [k: string]: unknown }[];
  let v = buildView(ev as never);
  assert.equal(taskActivity(v).kind, 'planning');
  ev.push({ ts: at(1), type: 'task.plan', plan: { goal: 'g', assignments: [{ to: 'worker-1', instruction: 'a' }, { to: 'worker-2', instruction: 'b' }], acceptance: [] } });
  ev.push({ ts: at(2), type: 'round.started', round: 1 });
  ev.push({ ts: at(3), type: 'task.result', round: 1, participantId: 'worker-1', text: 'r1' });
  v = buildView(ev as never);
  assert.deepEqual(taskActivity(v), { kind: 'working', waiting: ['worker-2'] });
  ev.push({ ts: at(4), type: 'agent.failed', round: 1, participantId: 'worker-2', error: '끊김' });
  ev.push({ ts: at(5), type: 'task.review', round: 1, reviews: [{ to: 'worker-1', verdict: 'revise', feedback: '줄 번호' }] });
  v = buildView(ev as never);
  assert.equal(v.task!.rounds[0]!.results[1]!.failed, '끊김');
  assert.deepEqual(taskActivity(v), { kind: 'working', waiting: ['worker-1'] }, '다시 고치라는 직원만 기다린다');
  ev.push({ ts: at(6), type: 'round.started', round: 2 }, { ts: at(7), type: 'task.result', round: 2, participantId: 'worker-1', text: 'r1b' });
  v = buildView(ev as never);
  assert.equal(taskActivity(v).kind, 'reviewing');
  ev.push({ ts: at(8), type: 'task.review', round: 2, reviews: [{ to: 'worker-1', verdict: 'accept', feedback: '좋음' }] });
  assert.equal(taskActivity(buildView(ev as never)).kind, 'reporting');
  ev.push({ ts: at(9), type: 'verdict', verdict: { conclusion: '요약', todo_draft: ['할 일'] }, report: { summary: '요약', result: '본문', open_issues: [], owner_actions: ['할 일'] } }, { ts: at(10), type: 'meeting.ended' });
  v = buildView(ev as never);
  assert.equal(v.task!.report!.result, '본문');
  assert.equal(v.agenda!.mode, 'task');
  assert.equal(v.debaters[1]!.role, 'reviewer');
  assert.equal(taskActivity(v).kind, 'done');
});
