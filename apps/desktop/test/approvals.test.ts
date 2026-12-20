import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { MockAdapter } from '../../../packages/engine/src/adapters/mock.ts';
import { approvalState, decide, readApproval, readDecisionDoc, renderApprovalInDecision, undo, type ApprovalDeps } from '../src/main/approvals.ts';
import { listMeetings, MeetingRunner, readMeetingEvents } from '../src/main/meetings.ts';
import type { StartOptions } from '../src/shared/types.ts';

const ROLES = fileURLToPath(new URL('../../../org/roles', import.meta.url));

const participant = (id: string, spec: string) => ({
  id,
  name: spec,
  // 실제 참가자처럼 종류(mock)와 모델(a)을 나눈다
  adapter: new MockAdapter(spec.slice(spec.indexOf(':') + 1), (req) => {
    if (req.prompt.includes('"type":"state_board"')) return JSON.stringify({ type: 'state_board', consensus: true });
    if (req.prompt.includes('"type":"verdict"')) return JSON.stringify({ type: 'verdict', adopted: 'A', conclusion: '이전 결론 문장' });
    return JSON.stringify({ type: 'proposal', position: `${id} 안` });
  }),
});

const options: StartOptions = {
  topic: '결재 테스트 안건',
  constraints: ['원래 제약'],
  debaters: ['mock:a', 'mock:b'],
  chair: 'mock:chair',
  maxRounds: 2,
  minRounds: 1,
  maxCalls: 20,
  project: tmpdir(),
  readFiles: true,
};

/** 끝난 회의 하나와 결재 의존성 */
async function setup(now = () => new Date()) {
  const runsDir = await mkdtemp(join(tmpdir(), 'runs-'));
  const runner = new MeetingRunner({ runsDir, rolesDir: ROLES, participant });
  const { id } = await runner.start(options, () => {});
  await runner.settle();
  const started: StartOptions[] = [];
  const deps: ApprovalDeps = {
    runsDir,
    defaultProject: tmpdir(),
    startFollowUp: async (o) => {
      started.push(o as StartOptions);
      const r = await runner.start(o, () => {});
      await runner.settle();
      return r;
    },
    now,
  };
  return { runsDir, runner, id, deps, started };
}

test('승인: 이력이 남고, 목록은 처리됨, 결정 문서의 상태 줄과 결재 기록이 바뀐다', async () => {
  const { runsDir, id, deps } = await setup();
  assert.equal((await listMeetings(runsDir))[0]!.status, 'pending');
  const entry = await decide(deps, id, { decision: 'approved', comment: '좋습니다' });
  assert.equal(entry.decision, 'approved');
  const [m] = await listMeetings(runsDir);
  assert.equal(m!.status, 'approved');
  assert.equal(m!.approval?.comment, '좋습니다');
  const doc = await readDecisionDoc(runsDir, id);
  assert.match(doc, /^상태: \*\*승인\*\*$/m);
  assert.match(doc, /## 대표 결재 기록\n- .* · 승인 · 좋습니다/);
  await assert.rejects(decide(deps, id, { decision: 'rejected', comment: 'x' }), /이미 결재한 회의/);
});

test('결재 취소: 10분 안에는 되돌려 다시 대기가 되고, 지나면 거절한다', async () => {
  let t = new Date('2026-12-20T03:00:00Z');
  const { runsDir, id, deps } = await setup(() => t);
  await decide(deps, id, { decision: 'rejected', comment: '범위가 너무 큽니다' });
  t = new Date('2026-12-20T03:05:00Z');
  await undo(deps, id);
  assert.equal((await listMeetings(runsDir))[0]!.status, 'pending');
  assert.match(await readDecisionDoc(runsDir, id), /^상태: \*\*대표 결재 대기\*\*$/m);
  assert.deepEqual((await readApproval(runsDir, id)).map((h) => h.decision), ['rejected', 'undone'], '지우지 않고 이력으로 남는다');
  await decide(deps, id, { decision: 'approved' });
  t = new Date('2026-12-20T03:20:00Z');
  await assert.rejects(undo(deps, id), /10분이 지나/);
});

test('보류: 다시 알림 전에는 보류, 시각이 지나면 다시 대기로 돌아온다', async () => {
  let t = new Date('2026-12-20T03:00:00Z');
  const { runsDir, id, deps } = await setup(() => t);
  await assert.rejects(decide(deps, id, { decision: 'held', remindAt: '2026-12-20T02:00:00Z' }), /지금보다 뒤/);
  await decide(deps, id, { decision: 'held', remindAt: '2026-12-20T04:00:00Z' });
  const history = await readApproval(runsDir, id);
  assert.equal(approvalState(history, t).status, 'held');
  t = new Date('2026-12-20T04:00:01Z');
  assert.deepEqual([approvalState(history, t).status, approvalState(history, t).remindDue], ['pending', true]);
  // 보류했던 건은 그대로 다시 결재할 수 있다
  await decide(deps, id, { decision: 'approved' });
});

test('수정 요청: 의견이 필요하고, 같은 직원으로 재회의를 열어 의견과 이전 결론을 제약으로 넘긴다', async () => {
  const { runsDir, id, deps, started } = await setup();
  await assert.rejects(decide(deps, id, { decision: 'changes', comment: ' ' }), /무엇을 고칠지/);
  await assert.rejects(decide(deps, id, { decision: 'rejected' }), /반려 사유/);
  const entry = await decide(deps, id, { decision: 'changes', comment: '비용을 다시 따져 주세요' });
  assert.ok(entry.followUpId);
  assert.deepEqual(started[0]!.debaters, ['mock:a', 'mock:b']);
  assert.equal(started[0]!.chair, 'mock:chair');
  assert.equal(started[0]!.revisionOf, id);
  assert.deepEqual(started[0]!.constraints, ['원래 제약', '대표 수정 요청: 비용을 다시 따져 주세요', '이전 결론 (수정 요청을 반영해 고칠 것): 이전 결론 문장']);
  const list = await listMeetings(runsDir);
  assert.equal(list.find((m) => m.id === id)!.status, 'changes');
  assert.equal(list.find((m) => m.id === entry.followUpId)!.revisionOf, id);
  const followEvents = await readMeetingEvents(runsDir, entry.followUpId!);
  assert.equal((followEvents[0]!.agenda as { revisionOf?: string }).revisionOf, id);

  // 수정 요청을 취소하면 그 재회의를 멈추라고 한다 (진행 중일 때만 실제로 멈춘다)
  const stopped: string[] = [];
  await undo({ ...deps, stopIfLive: async (x) => void stopped.push(x) }, id);
  assert.deepEqual(stopped, [entry.followUpId]);
  assert.equal((await listMeetings(runsDir)).find((m) => m.id === id)!.status, 'pending');
});

test('재회의를 못 열면 결재도 남기지 않는다', async () => {
  const { runsDir, id, deps } = await setup();
  await assert.rejects(
    decide({ ...deps, startFollowUp: async () => Promise.reject(new Error('이미 진행 중인 회의가 있습니다')) }, id, { decision: 'changes', comment: '다시' }),
    /이미 진행 중/,
  );
  assert.deepEqual(await readApproval(runsDir, id), []);
});

test('끝나지 않은 회의는 결재할 수 없고, 결정 문서 렌더는 기록을 한 번만 붙인다', async () => {
  const runsDir = await mkdtemp(join(tmpdir(), 'runs-'));
  const runner = new MeetingRunner({ runsDir, rolesDir: ROLES, participant });
  const { id } = await runner.start(options, () => {});
  await runner.stop();
  const deps: ApprovalDeps = { runsDir, defaultProject: tmpdir(), startFollowUp: async () => ({ id: 'x' }) };
  await assert.rejects(decide(deps, id, { decision: 'approved' }), /끝난 회의만/);

  const md = '# 결정 문서\n\n상태: **대표 결재 대기**\n\n본문\n';
  const once = renderApprovalInDecision(md, [{ decision: 'approved', at: 't1' }]);
  const twice = renderApprovalInDecision(once, [{ decision: 'approved', at: 't1' }, { decision: 'undone', at: 't2' }]);
  assert.equal(twice.split('## 대표 결재 기록').length, 2);
  assert.match(twice, /상태: \*\*대표 결재 대기\*\*/);
  assert.match(twice, /- t2 · 결재 취소/);
  // 사람이 읽는 문서에는 이 PC 시간대로 적는다 (approval.json은 ISO 그대로)
  const prevTz = process.env.TZ;
  process.env.TZ = 'Asia/Seoul';
  try {
    // 다시 알림은 먼 미래로: 지금 시각이 지나면 보류가 끝난 것으로 보여 테스트가 깨진다
    const held = renderApprovalInDecision(md, [{ decision: 'held', at: '2026-12-19T21:00:00.000Z', remindAt: '2099-12-20T04:00:00.000Z' }]);
    assert.match(held, /상태: \*\*보류 \(다시 알림 2099-12-20 13:00 \(UTC\+9\)\)\*\*/);
    assert.match(held, /- 2026-12-20 06:00 \(UTC\+9\) · 보류 · 다시 알림 2099-12-20 13:00 \(UTC\+9\)/);
  } finally {
    if (prevTz === undefined) delete process.env.TZ;
    else process.env.TZ = prevTz;
  }
  void readFile;
});

test('보류 다시 알림: 시각이 지나 대기로 돌아온 보류 건만, 같은 보류는 한 번만', async () => {
  const { dueReminders } = await import('../src/shared/approval.ts');
  const held = (remindAt: string) => ({ decision: 'held' as const, at: 't', remindAt });
  const list = [
    { id: 'a', topic: 'A', status: 'pending', approval: held('2026-12-20T04:00:00.000Z') }, // 시각 지남 → 대기로 돌아옴
    { id: 'b', topic: 'B', status: 'held', approval: held('2026-12-20T09:00:00.000Z') }, // 아직 보류
    { id: 'c', topic: 'C', status: 'pending' }, // 처음부터 대기
    { id: 'd', topic: 'D', status: 'approved', approval: { decision: 'approved' as const, at: 't' } },
  ];
  const notified = new Set<string>();
  const due = dueReminders(list, notified);
  assert.deepEqual(due.map((r) => r.id), ['a']);
  notified.add(due[0]!.key);
  assert.deepEqual(dueReminders(list, notified), [], '한 번 알린 보류는 다시 알리지 않는다');
  // 다시 보류하면 (다른 시각) 또 알린다
  assert.deepEqual(dueReminders([{ ...list[0]!, approval: held('2026-12-21T00:00:00.000Z') }], notified).map((r) => r.id), ['a']);
});

test('보류 빠른 선택: 아직 1시간 넘게 남은 오늘 시각만, 내일 9시, 다음 주 월요일(내일이 월요일이면 생략)', async () => {
  const { remindPresets, toLocalInput } = await import('../src/shared/approval.ts');
  const labels = (d: Date) => remindPresets(d).map((p) => `${p.label}=${toLocalInput(p.at).slice(5)}`);
  // 2026-12-20은 일요일
  assert.deepEqual(labels(new Date(2026, 11, 20, 7, 56)), ['1시간 뒤=12-20T08:56', '오늘 오전 9시=12-20T09:00', '오늘 오후 6시=12-20T18:00', '내일 오전 9시=12-21T09:00']);
  assert.deepEqual(labels(new Date(2026, 11, 22, 8, 30)), ['1시간 뒤=12-22T09:30', '오늘 오후 6시=12-22T18:00', '내일 오전 9시=12-23T09:00', '다음 주 월요일 오전 9시=12-28T09:00'], '9시까지 1시간이 안 남으면 오늘 9시는 뺀다');
  assert.deepEqual(labels(new Date(2026, 11, 22, 17, 30)).map((s) => s.split('=')[0]), ['1시간 뒤', '내일 오전 9시', '다음 주 월요일 오전 9시']);
  assert.equal(toLocalInput(new Date(2026, 0, 5, 3, 4)), '2026-01-05T03:04');
});

test('의견 문구 단추: 빈 칸이면 그 문구, 쓴 글 뒤에는 새 줄로, 다시 누르면 그 줄만 뺀다', async () => {
  const { togglePhrase, COMMENT_PHRASES } = await import('../src/shared/approval.ts');
  assert.equal(togglePhrase('', '근거가 부족합니다'), '근거가 부족합니다');
  assert.equal(togglePhrase('표 숫자가 틀림  \n', '근거가 부족합니다'), '표 숫자가 틀림\n근거가 부족합니다');
  assert.equal(togglePhrase('표 숫자가 틀림\n근거가 부족합니다', '근거가 부족합니다'), '표 숫자가 틀림', '다시 누르면 뺀다');
  assert.equal(togglePhrase('이 근거가 부족합니다 특히 표', '근거가 부족합니다'), '이 근거가 부족합니다 특히 표', '대표가 고쳐 쓴 문장 속은 건드리지 않는다');
  assert.ok(COMMENT_PHRASES.changes.length >= 3 && COMMENT_PHRASES.rejected.length >= 3);
});
