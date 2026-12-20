// 결재: 회의 결론에 대한 대표의 승인·수정 요청·반려·보류. 회의 폴더의 approval.json에 이력으로 쌓는다 (지우지 않는다).
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { localStamp } from '../../../../packages/engine/src/decision.ts';
import { buildView } from '../shared/meetingState.ts';
import { approvalState, UNDO_MS, validateRequest } from '../shared/approval.ts';
import type { ApprovalEntry, ApprovalRequest, RunOptions } from '../shared/types.ts';
import { optionsFromMeeting, readMeetingEvents } from './meetings.ts';
import { cancelFromApproval, createFromApproval } from './tickets.ts';
import { mergeWork, removeWorkspace, revertCommit } from './taskWorkspace.ts';
import { runProcess } from '../../../../packages/engine/src/process.ts';
import type { Git } from './work.ts';

const git = (deps: { git?: Git }): Git => deps.git ?? ((args, cwd) => runProcess('git', args, { cwd, timeoutMs: 120_000 }));

/** 맡긴 일의 코드 작업 (결재 승인 = 병합) */
export function taskWork(events: Awaited<ReturnType<typeof readMeetingEvents>>): { project: string; dir: string; branch: string; base: string; commit: string } | undefined {
  const w = events.findLast((e) => e.type === 'verdict')?.work as { dir: string; branch: string; base: string; commit: string } | undefined;
  const project = (events.find((e) => e.type === 'meeting.started')?.agenda as { readableDir?: string } | undefined)?.readableDir;
  return w && project ? { ...w, project } : undefined;
}

/** 승인: 처음이면 작업 브랜치를 병합하고, 전에 결재 취소로 되돌렸으면 그 되돌림을 되돌린다 */
async function applyCode(g: Git, w: NonNullable<ReturnType<typeof taskWork>>, history: ApprovalEntry[]): Promise<Pick<ApprovalEntry, 'merged' | 'mergeKind'>> {
  const lastOp = [...history].reverse().find((h) => h.merged || h.reverted);
  if (lastOp?.reverted) return { merged: await revertCommit(g, w.project, lastOp.reverted, false), mergeKind: 'revert' };
  const merged = await mergeWork(g, w.project, w.branch, `AI 작업 병합: ${w.branch}`);
  await removeWorkspace(g, w.project, w, 'merged');
  return { merged, mergeKind: 'merge' };
}

const ID = /^[\w-]+$/;
const fileOf = (runsDir: string, id: string) => {
  if (!ID.test(id)) throw new Error(`잘못된 회의 id: ${id}`);
  return join(runsDir, id, 'approval.json');
};

export { approvalState, UNDO_MS, validateRequest };

export async function readApproval(runsDir: string, id: string): Promise<ApprovalEntry[]> {
  const f = fileOf(runsDir, id);
  if (!existsSync(f)) return [];
  try {
    const j = JSON.parse(await readFile(f, 'utf8')) as { history?: ApprovalEntry[] };
    return Array.isArray(j.history) ? j.history : [];
  } catch {
    return [];
  }
}

const LABEL: Record<ApprovalEntry['decision'], string> = {
  approved: '승인',
  changes: '수정 요청 (재회의)',
  rejected: '반려',
  held: '보류',
  undone: '결재 취소',
};
const MARK = '<!-- 대표 결재 기록 -->';

/** 결정 문서의 상태 줄과 맨 아래 결재 기록을 이력에 맞춰 다시 쓴다 */
export function renderApprovalInDecision(md: string, history: ApprovalEntry[]): string {
  const state = approvalState(history);
  const status =
    state.status === 'pending'
      ? '대표 결재 대기'
      : state.status === 'held'
        ? `보류 (다시 알림 ${localStamp(state.last!.remindAt ?? '')})`
        : LABEL[state.status as ApprovalEntry['decision']];
  const body = md.split(MARK)[0]!.trimEnd().replace(/^상태: \*\*.*\*\*$/m, `상태: **${status}**`);
  if (!history.length) return `${body}\n`;
  const rows = history.map(
    (h) => `- ${localStamp(h.at)} · ${LABEL[h.decision]}${h.remindAt ? ` · 다시 알림 ${localStamp(h.remindAt)}` : ''}${h.comment ? ` · ${h.comment.replace(/\s+/g, ' ')}` : ''}${h.followUpId ? ` · 재회의 ${h.followUpId}` : ''}`,
  );
  return `${body}\n\n${MARK}\n## 대표 결재 기록\n${rows.join('\n')}\n`;
}

/** 수정 요청 → 같은 안건·같은 직원으로 다시 회의. 대표 의견과 이전 결론을 제약으로 붙인다. */
export function followUpOptions(id: string, events: Awaited<ReturnType<typeof readMeetingEvents>>, comment: string, defaultProject: string): RunOptions {
  const conclusion = (buildView(events).verdict?.conclusion ?? '').replace(/\s+/g, ' ').slice(0, 600);
  return optionsFromMeeting(id, events, defaultProject, [`대표 수정 요청: ${comment.trim()}`, ...(conclusion ? [`이전 결론 (수정 요청을 반영해 고칠 것): ${conclusion}`] : [])]);
}

export interface ApprovalDeps {
  runsDir: string;
  defaultProject: string;
  /** 수정 요청 때 재회의를 연다. 다른 회의가 진행 중이면 예외. */
  startFollowUp: (o: RunOptions) => Promise<{ id: string }>;
  /** 맡긴 일의 코드 병합·되돌리기에 쓰는 git (테스트에서 바꿔 끼운다) */
  git?: Git;
  /** 수정 요청을 취소할 때, 그 요청으로 열린 재회의가 아직 진행 중이면 멈춘다 */
  stopIfLive?: (id: string) => Promise<void>;
  now?: () => Date;
}

export async function decide(deps: ApprovalDeps, id: string, r: ApprovalRequest): Promise<ApprovalEntry> {
  const now = deps.now?.() ?? new Date();
  validateRequest(r, now);
  const events = await readMeetingEvents(deps.runsDir, id);
  if (!events.some((e) => e.type === 'meeting.ended')) throw new Error('끝난 회의만 결재할 수 있습니다');
  const history = await readApproval(deps.runsDir, id);
  const state = approvalState(history, now);
  if (state.status !== 'pending' && state.status !== 'held') throw new Error('이미 결재한 회의입니다. 바꾸려면 먼저 결재를 취소하세요');

  const entry: ApprovalEntry = { decision: r.decision, at: now.toISOString() };
  const comment = r.comment?.trim();
  if (comment) entry.comment = comment;
  if (r.decision === 'held') entry.remindAt = new Date(r.remindAt!).toISOString();
  // 맡긴 일의 코드: 승인 = 병합 (대표 결정 2026-12-20). 병합을 못 하면 결재도 남기지 않는다
  const work = taskWork(events);
  if (work && r.decision === 'approved') Object.assign(entry, await applyCode(git(deps), work, history));
  // 재회의를 먼저 연다: 못 열면 결재도 남기지 않는다 (대표가 나중에 다시 누를 수 있게)
  if (r.decision === 'changes') entry.followUpId = (await deps.startFollowUp(followUpOptions(id, events, comment!, deps.defaultProject))).id;
  // 반려·수정 요청: 작업 폴더만 치우고 브랜치는 남긴다 (결재 취소 후 다시 승인하면 병합할 수 있게)
  if (work && (r.decision === 'rejected' || r.decision === 'changes')) await removeWorkspace(git(deps), work.project, work, 'keep');

  await save(deps.runsDir, id, [...history, entry]);
  // 승인하면 할 일 초안이 업무 보드의 대기 업무가 된다
  if (entry.decision === 'approved') await createFromApproval(deps.runsDir, id, now);
  return entry;
}

export async function undo(deps: ApprovalDeps, id: string): Promise<ApprovalEntry> {
  const now = deps.now?.() ?? new Date();
  const history = await readApproval(deps.runsDir, id);
  const last = history.at(-1);
  if (!last || last.decision === 'undone') throw new Error('되돌릴 결재가 없습니다');
  if (now.getTime() - new Date(last.at).getTime() > UNDO_MS) throw new Error('결재 후 10분이 지나 되돌릴 수 없습니다');
  const entry: ApprovalEntry = { decision: 'undone', at: now.toISOString() };
  // 맡긴 일의 코드를 병합했으면, 기록을 지우지 않고 되돌리는 커밋을 만든다 (대표 결정 2026-12-20). 못 하면 취소도 하지 않는다
  if (last.decision === 'approved' && last.merged) {
    const work = taskWork(await readMeetingEvents(deps.runsDir, id));
    if (work) entry.reverted = await revertCommit(git(deps), work.project, last.merged, last.mergeKind !== 'revert');
  }
  // 저장은 코드 되돌리기 뒤에: 되돌리기가 실패하면 결재 취소도 남기지 않는다
  await save(deps.runsDir, id, [...history, entry]);
  // 승인을 취소하면 그 결정에서 나온 업무 중 아직 대기인 것을 거둔다
  if (last.decision === 'approved') await cancelFromApproval(deps.runsDir, id, now);
  // 수정 요청을 취소하면 그 요청으로 열린 재회의도 (아직 진행 중이면) 멈춘다. 끝난 재회의 결과는 따로 남는다.
  if (last.decision === 'changes' && last.followUpId) await deps.stopIfLive?.(last.followUpId);
  return entry;
}

async function save(runsDir: string, id: string, history: ApprovalEntry[]): Promise<void> {
  await writeFile(fileOf(runsDir, id), `${JSON.stringify({ history }, null, 2)}\n`, 'utf8');
  const doc = join(runsDir, id, 'decision.md');
  if (existsSync(doc)) await writeFile(doc, renderApprovalInDecision(await readFile(doc, 'utf8'), history), 'utf8');
}

/** 결정 문서 전문 (화면의 "펼치기") */
export async function readDecisionDoc(runsDir: string, id: string): Promise<string> {
  const f = join(runsDir, id, 'decision.md');
  if (!ID.test(id) || !existsSync(f)) return '';
  return readFile(f, 'utf8');
}
