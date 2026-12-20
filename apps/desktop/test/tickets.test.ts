import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { MockAdapter } from '../../../packages/engine/src/adapters/mock.ts';
import { decide, undo } from '../src/main/approvals.ts';
import { MeetingRunner } from '../src/main/meetings.ts';
import { actOnTicket, loadTickets } from '../src/main/tickets.ts';
import { applyTicketAction, cancelForMeeting, ticketsFromApproval, undoImpact } from '../src/shared/tickets.ts';
import type { Company } from '../src/shared/types.ts';

const ROLES = fileURLToPath(new URL('../../../org/roles', import.meta.url));

test('업무 규칙: 승인으로 생성(중복 없음) → 순서 바꾸기 → 담당 지정(교차 검토) → 중단·완료·다시 열기 → 취소는 대기만', () => {
  let ts = ticketsFromApproval([], 'm1', '저장 방식', ['할 일 A', ' ', '할 일 B'], 't0');
  assert.deepEqual(ts.map((x) => [x.id, x.title, x.order]), [['T-001', '할 일 A', 1], ['T-002', '할 일 B', 2]]);
  assert.equal(ticketsFromApproval(ts, 'm1', '저장 방식', ['또'], 't1'), ts, '같은 회의는 다시 만들지 않는다');
  ts = applyTicketAction(ts, ['Codex', 'Gemini'], { type: 'add', title: '직접 추가' }, 't1');
  assert.equal(ts.at(-1)!.id, 'T-003');
  ts = applyTicketAction(ts, [], { type: 'move', id: 'T-002', dir: 'up' }, 't2');
  assert.deepEqual(ts.filter((x) => x.status === 'todo').sort((a, b) => a.order - b.order).map((x) => x.id), ['T-002', 'T-001', 'T-003']);
  assert.throws(() => applyTicketAction(ts, ['Codex'], { type: 'assign', id: 'T-001', assignee: 'Codex', reviewer: 'Codex' }, 't'), /교차 검토/);
  assert.throws(() => applyTicketAction(ts, ['Codex'], { type: 'assign', id: 'T-001', assignee: '없는 사람' }, 't'), /회사에 없는 직원/);
  ts = applyTicketAction(ts, ['Codex', 'Gemini'], { type: 'assign', id: 'T-001', assignee: 'Codex', reviewer: 'Gemini' }, 't3');
  ts = applyTicketAction(ts, [], { type: 'stop', id: 'T-001' }, 't4');
  assert.equal(ts.find((x) => x.id === 'T-001')!.stopped, true);
  ts = applyTicketAction(ts, [], { type: 'complete', id: 'T-001', note: '직접 고침' }, 't5');
  const done = ts.find((x) => x.id === 'T-001')!;
  assert.deepEqual([done.status, done.stopped, done.doneAt], ['done', false, 't5']);
  assert.match(done.log.at(-1)!.text, /대표가 직접 처리해 완료 — 직접 고침/);
  assert.throws(() => applyTicketAction(ts, [], { type: 'move', id: 'T-001', dir: 'up' }, 't'), /대기 중인 업무만/);
  ts = cancelForMeeting(ts, 'm1', 't6');
  assert.deepEqual(ts.map((x) => x.status), ['done', 'cancelled', 'todo'], '완료된 것과 직접 추가한 것은 그대로');
  ts = applyTicketAction(ts, [], { type: 'reopen', id: 'T-001' }, 't7');
  assert.equal(ts.find((x) => x.id === 'T-001')!.status, 'todo');
  assert.throws(() => applyTicketAction(ts, [], { type: 'add', title: '  ' }, 't'), /1~300자/);
});

test('결재와 연결: 승인하면 할 일 초안이 대기 업무가 되고, 승인을 취소하면 대기 업무가 취소된다', async () => {
  const runsDir = await mkdtemp(join(tmpdir(), 'runs-'));
  const runner = new MeetingRunner({
    runsDir,
    rolesDir: ROLES,
    participant: (id, spec) => ({
      id,
      name: spec,
      adapter: new MockAdapter(spec.slice(spec.indexOf(':') + 1), (req) => {
        if (req.prompt.includes('"type":"state_board"')) return JSON.stringify({ type: 'state_board', consensus: true });
        if (req.prompt.includes('"type":"verdict"')) return JSON.stringify({ type: 'verdict', adopted: 'A', conclusion: 'c', todo_draft: ['[개발] 저장 계층 구현', '[리뷰/QA] 복구 테스트'] });
        return JSON.stringify({ type: 'proposal', position: `${id} 안` });
      }),
    }),
  });
  const { id } = await runner.start({ topic: '저장 방식', constraints: [], debaters: ['mock:a', 'mock:b'], chair: 'mock:chair', maxRounds: 1, minRounds: 1, maxCalls: 10, project: tmpdir(), readFiles: false }, () => {});
  await runner.settle();
  const deps = { runsDir, defaultProject: tmpdir(), startFollowUp: async () => ({ id: 'x' }) };

  await decide(deps, id, { decision: 'approved' });
  let ts = await loadTickets(runsDir);
  assert.deepEqual(ts.map((x) => [x.title, x.status, x.meetingId, x.topic]), [
    ['[개발] 저장 계층 구현', 'todo', id, '저장 방식'],
    ['[리뷰/QA] 복구 테스트', 'todo', id, '저장 방식'],
  ]);

  const company = { staff: [{ name: 'Codex' }, { name: 'Gemini' }] } as unknown as Company;
  await actOnTicket(runsDir, company, { type: 'complete', id: 'T-001' });
  await undo(deps, id);
  ts = await loadTickets(runsDir);
  assert.deepEqual(ts.map((x) => x.status), ['done', 'cancelled'], '이미 끝낸 업무는 남기고 대기만 취소');
});

test('결재 취소 영향: 시작 전 업무만 함께 취소되고, 손댄 업무는 남는다 (실제 취소와 같은 기준)', () => {
  const at = '2026-12-20T00:00:00.000Z';
  let ts = ticketsFromApproval([], 'm1', '안건', ['a', 'b', 'c'], at);
  ts = ticketsFromApproval(ts, 'm2', '다른 안건', ['x'], at);
  ts = ts.map((t, i) => (i === 1 ? { ...t, status: 'done' as const } : t));
  assert.deepEqual(undoImpact(ts, 'm1'), { cancel: 2, keep: 1 });
  const after = cancelForMeeting(ts, 'm1', at);
  assert.equal(after.filter((t) => t.meetingId === 'm1' && t.status === 'cancelled').length, 2, '미리 보인 수만큼 실제로 취소된다');
  assert.deepEqual(undoImpact(after, 'm1'), { cancel: 0, keep: 1 }, '이미 취소된 업무는 세지 않는다');
  assert.deepEqual(undoImpact(ts, 'nope'), { cancel: 0, keep: 0 });
});
