// 엔진 이벤트 목록 → 화면에 그릴 회의 상태. 실시간 진행과 지난 기록 재생이 같은 함수를 쓴다.
import type { Board, Statement, Verdict } from '../../../../packages/engine/src/model.ts';
import type { MeetingEvent, MeetingSummary } from './types.ts';

export type { Board, Statement, Verdict };

export interface Person {
  id: string;
  name: string;
  kind: string;
  model: string;
  /** 맡기기의 직원 직책 */
  role?: string;
}

export interface StatementView {
  round: number;
  participantId: string;
  label: string;
  data: Statement | null;
  raw: string;
  /** 이 라운드 발언에 실패했을 때의 사유 */
  failed?: string;
  ts: string;
}

export interface RoundView {
  round: number;
  startedAt: string;
  statements: StatementView[];
  board?: Board;
  boardAt?: string;
}

export type Phase = 'starting' | 'running' | 'ended' | 'failed' | 'aborted';

/** 회의 중 대표 개입과 그 결과. 일어난 라운드에 시간 순으로 끼워 그린다. */
export interface OwnerMessage {
  kind: 'instruction' | 'question' | 'answer' | 'answer_failed' | 'round_added' | 'conclude' | 'paused' | 'resumed';
  /** 일어났을 때 진행 중이던 라운드 (시작 전이면 1) */
  round: number;
  ts: string;
  text?: string;
  /** 질문 받는 직원 / 답한 직원 */
  to?: string;
  from?: string;
  question?: string;
  maxRounds?: number;
}

export interface MeetingView {
  agenda?: { topic: string; constraints: string[]; readableDir?: string; origin?: string; why?: string; revisionOf?: string; mode?: 'task'; browser?: 'visible' | 'headless' };
  chair?: Person;
  debaters: Person[];
  labels: Record<string, string>;
  maxRounds: number;
  minRounds: number;
  maxCalls: number | null;
  calls: number;
  rounds: RoundView[];
  phase: Phase;
  verdict?: Verdict;
  verdictAt?: string;
  decisionFile?: string;
  error?: string;
  earlyStopRound?: number;
  budgetStopRound?: number;
  deniedReads: { participantId: string; files: string[] }[];
  badJson: number;
  startedAt?: string;
  endedAt?: string;
  owner: OwnerMessage[];
  paused: boolean;
  /** 대표가 "지금 결론"을 눌렀다: 이번 라운드 뒤 판정 */
  concludeRequested: boolean;
  /** 메인에게 맡긴 일 (agenda.mode === 'task') */
  task?: TaskView;
}

/** 맡기기: 메인의 지시 → 직원 결과 → 메인 검토(통과·다시) 반복 → 최종 보고 */
export interface TaskView {
  plan?: { goal: string; assignments: { to: string; instruction: string; deliverable?: string }[]; acceptance: string[] };
  planAt?: string;
  rounds: { round: number; results: { participantId: string; text: string; ts: string; failed?: string; code?: TaskCode }[]; reviews?: { to: string; verdict: 'accept' | 'revise'; feedback: string; checks?: string[] }[]; reviewAt?: string }[];
  report?: { summary: string; result: string; open_issues: string[]; owner_actions: string[] };
  /** 코드 맡기기의 작업 폴더·브랜치 (결재 승인 = 이 브랜치 병합) */
  code?: { dir: string; branch: string; base: string; commit?: string; files?: TaskCode['files'] };
}

export interface TaskCode {
  files: { path: string; added: number; removed: number }[];
  diff: string;
  commit: string;
}

function withTaskRound(v: MeetingView, round: number, fn: (r: TaskView['rounds'][number]) => TaskView['rounds'][number]): MeetingView {
  const t = v.task ?? { rounds: [] };
  const rounds = t.rounds.some((r) => r.round === round) ? t.rounds : [...t.rounds, { round, results: [] }];
  return { ...v, task: { ...t, rounds: rounds.map((r) => (r.round === round ? fn(r) : r)) } };
}

/** 맡기기의 지금 할 일: 누가 무엇을 기다리는지 */
export function taskActivity(v: MeetingView): { kind: 'planning' | 'working' | 'reviewing' | 'reporting' | 'done'; waiting: string[] } {
  if (v.phase === 'ended' || v.phase === 'failed' || v.phase === 'aborted') return { kind: 'done', waiting: [] };
  const t = v.task;
  if (!t?.plan) return { kind: 'planning', waiting: [] };
  const last = t.rounds.at(-1);
  if (!last) return { kind: 'working', waiting: t.plan.assignments.map((a) => a.to) };
  if (last.reviews) {
    const again = last.reviews.filter((r) => r.verdict === 'revise').map((r) => r.to);
    return again.length && last.round < v.maxRounds ? { kind: 'working', waiting: again } : { kind: 'reporting', waiting: [] };
  }
  const prev = t.rounds.at(-2)?.reviews;
  const expected = prev ? prev.filter((r) => r.verdict === 'revise').map((r) => r.to) : t.plan.assignments.map((a) => a.to);
  const waiting = expected.filter((id) => !last.results.some((r) => r.participantId === id));
  return waiting.length ? { kind: 'working', waiting } : { kind: 'reviewing', waiting: [] };
}

export function emptyView(): MeetingView {
  return { debaters: [], labels: {}, maxRounds: 0, minRounds: 1, maxCalls: null, calls: 0, rounds: [], phase: 'starting', deniedReads: [], badJson: 0, owner: [], paused: false, concludeRequested: false };
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

function withRound(v: MeetingView, round: number, fn: (r: RoundView) => RoundView): MeetingView {
  return { ...v, rounds: v.rounds.map((r) => (r.round === round ? fn(r) : r)) };
}

function owner(v: MeetingView, e: MeetingEvent, m: Omit<OwnerMessage, 'round' | 'ts'>): MeetingView {
  return { ...v, owner: [...v.owner, { ...m, round: v.rounds.at(-1)?.round ?? 1, ts: e.ts }] };
}

export function applyEvent(v: MeetingView, e: MeetingEvent): MeetingView {
  switch (e.type) {
    case 'owner.instruction':
      return owner(v, e, { kind: 'instruction', text: str(e.text) });
    case 'owner.question':
      return owner(v, e, { kind: 'question', text: str(e.text), to: str(e.to) });
    case 'owner.answer':
      return owner(v, e, { kind: 'answer', text: str(e.text), from: str(e.from), question: str(e.question) });
    case 'owner.answer_failed':
      return owner(v, e, { kind: 'answer_failed', text: str(e.error), from: str(e.from), question: str(e.question) });
    case 'owner.round_added':
      return owner({ ...v, maxRounds: Number(e.maxRounds) || v.maxRounds, minRounds: Number(e.minRounds) || v.minRounds, concludeRequested: false }, e, {
        kind: 'round_added',
        maxRounds: Number(e.maxRounds) || v.maxRounds,
      });
    case 'owner.conclude':
      return owner({ ...v, concludeRequested: true }, e, { kind: 'conclude' });
    case 'owner.paused':
      return owner({ ...v, paused: true }, e, { kind: 'paused' });
    case 'owner.resumed':
      return owner({ ...v, paused: false }, e, { kind: 'resumed' });
    case 'meeting.started':
      return {
        ...v,
        agenda: e.agenda as MeetingView['agenda'],
        chair: e.chair as Person,
        debaters: (e.debaters as Person[]) ?? [],
        labels: (e.labels as Record<string, string>) ?? {},
        maxRounds: Number(e.maxRounds) || 0,
        minRounds: Number(e.minRounds) || 1,
        maxCalls: typeof e.maxCalls === 'number' ? e.maxCalls : null,
        startedAt: e.ts,
      };
    case 'round.started':
      return { ...v, phase: 'running', rounds: [...v.rounds, { round: Number(e.round), startedAt: e.ts, statements: [] }] };
    case 'agent.call':
      return { ...v, calls: v.calls + 1 };
    case 'statement':
      return withRound(v, Number(e.round), (r) => ({
        ...r,
        statements: [
          ...r.statements,
          { round: r.round, participantId: str(e.participantId), label: str(e.label), data: (e.data as Statement) ?? null, raw: str(e.raw), ts: e.ts },
        ],
      }));
    case 'task.plan':
      return { ...v, task: { ...(v.task ?? { rounds: [] }), plan: e.plan as TaskView['plan'], planAt: e.ts } };
    case 'task.code':
      return { ...v, task: { ...(v.task ?? { rounds: [] }), code: { dir: str(e.dir), branch: str(e.branch), base: str(e.base) } } };
    case 'task.result':
      return withTaskRound(v, Number(e.round), (r) => ({ ...r, results: [...r.results, { participantId: str(e.participantId), text: str(e.text), ts: e.ts, ...(e.code ? { code: e.code as TaskCode } : {}) }] }));
    case 'task.review':
      return withTaskRound(v, Number(e.round), (r) => ({ ...r, reviews: (e.reviews as TaskView['rounds'][number]['reviews']) ?? [], reviewAt: e.ts }));
    case 'agent.failed': {
      const id = str(e.participantId);
      if (v.agenda?.mode === 'task')
        return withTaskRound(v, Number(e.round), (r) => ({ ...r, results: [...r.results, { participantId: id, text: '', ts: e.ts, failed: str(e.error) }] }));
      return withRound(v, Number(e.round), (r) => ({
        ...r,
        statements: [...r.statements, { round: r.round, participantId: id, label: v.labels[id] ?? '?', data: null, raw: '', failed: str(e.error), ts: e.ts }],
      }));
    }
    case 'agent.bad_json':
      return { ...v, badJson: v.badJson + 1 };
    case 'agent.denied_read':
      return { ...v, deniedReads: [...v.deniedReads, { participantId: str(e.participantId), files: (e.files as string[]) ?? [] }] };
    case 'board':
      return withRound(v, Number(e.round), (r) => ({ ...r, board: e.board as Board, boardAt: e.ts }));
    case 'meeting.consensus':
      return { ...v, earlyStopRound: Number(e.round) };
    case 'meeting.budget_stop':
      return { ...v, budgetStopRound: Number(e.round) };
    case 'verdict':
      return {
        ...v,
        verdict: e.verdict as Verdict,
        verdictAt: e.ts,
        ...(e.report ? { task: { ...(v.task ?? { rounds: [] }), report: e.report as TaskView['report'], ...(e.work ? { code: { ...(v.task?.code ?? {}), ...(e.work as NonNullable<TaskView['code']>) } } : {}) } } : {}),
      };
    case 'meeting.ended':
      return { ...v, phase: 'ended', decisionFile: str(e.decisionFile), endedAt: e.ts, paused: false };
    case 'meeting.failed':
      return { ...v, phase: 'failed', error: str(e.error), endedAt: e.ts, paused: false };
    case 'meeting.aborted':
      return { ...v, phase: 'aborted', endedAt: e.ts, paused: false };
    default:
      return v;
  }
}

export function buildView(events: MeetingEvent[]): MeetingView {
  return events.reduce(applyEvent, emptyView());
}

export const currentRound = (v: MeetingView): RoundView | undefined => v.rounds.at(-1);

/** 이 라운드에서 아직 발언하지 않은 토론자 */
export function waitingDebaters(v: MeetingView): Person[] {
  const r = currentRound(v);
  if (v.phase !== 'running' || !r) return [];
  const spoke = new Set(r.statements.map((s) => s.participantId));
  return v.debaters.filter((d) => !spoke.has(d.id));
}

/** 진행 중인 회의에서 지금 누가 무엇을 하고 있는지 */
export type Activity =
  | { kind: 'starting' }
  | { kind: 'debaters'; who: Person[]; round: number }
  | { kind: 'board'; round: number }
  | { kind: 'next-round'; round: number }
  | { kind: 'verdict' }
  | { kind: 'saving' }
  | { kind: 'done' };

export function activity(v: MeetingView): Activity {
  if (v.phase === 'starting') return { kind: 'starting' };
  if (v.phase !== 'running') return { kind: 'done' };
  if (v.verdict) return { kind: 'saving' };
  const r = currentRound(v);
  if (!r) return { kind: 'starting' };
  const who = waitingDebaters(v);
  if (who.length) return { kind: 'debaters', who, round: r.round };
  if (!r.board) return { kind: 'board', round: r.round };
  const stops = v.concludeRequested || (r.board.consensus === true && r.round >= v.minRounds) || r.round >= v.maxRounds || v.budgetStopRound !== undefined;
  return stops ? { kind: 'verdict' } : { kind: 'next-round', round: r.round + 1 };
}

export type StepState = 'done' | 'now' | 'todo' | 'skipped';
export interface Step {
  key: 'submit' | 'round' | 'verdict' | 'approve';
  round?: number;
  state: StepState;
}

/** 진행 단계 줄: 안건 상정 → 1R … NR → 의장 판정 → 대표 결재 */
export function stages(v: MeetingView): Step[] {
  const a = activity(v);
  const finished = v.phase === 'ended';
  const steps: Step[] = [{ key: 'submit', state: v.startedAt ? 'done' : 'now' }];
  const lastRound = v.rounds.length;
  for (let n = 1; n <= Math.max(v.maxRounds, lastRound); n++) {
    const r = v.rounds.find((x) => x.round === n);
    let state: StepState = 'todo';
    if (r?.board) state = 'done';
    else if (r) state = 'now';
    else if (v.verdict || finished || a.kind === 'verdict') state = 'skipped';
    steps.push({ key: 'round', round: n, state });
  }
  steps.push({ key: 'verdict', state: v.verdict ? 'done' : a.kind === 'verdict' ? 'now' : 'todo' });
  steps.push({ key: 'approve', state: finished ? 'now' : 'todo' });
  return steps;
}

export const personById = (v: MeetingView, id: string): Person | undefined =>
  v.chair?.id === id ? v.chair : v.debaters.find((d) => d.id === id);

/** 아직 답이 오지 않은 대표 질문 (질문 받은 직원 id 목록) */
export function waitingAnswers(v: MeetingView): string[] {
  const open: string[] = [];
  for (const m of v.owner) {
    if (m.kind === 'question' && m.to) open.push(m.to);
    if ((m.kind === 'answer' || m.kind === 'answer_failed') && m.from) {
      const i = open.indexOf(m.from);
      if (i >= 0) open.splice(i, 1);
    }
  }
  return open;
}

/** 지금 대표가 할 수 있는 개입 (판정이 시작되면 지시·질문·라운드 추가·결론은 닫힌다) */
export function ownerCan(v: MeetingView): { talk: boolean; addRound: boolean; conclude: boolean; pause: boolean } {
  const live = v.phase === 'running' || v.phase === 'starting';
  const a = activity(v);
  const judging = a.kind === 'verdict' || a.kind === 'saving' || Boolean(v.verdict);
  const open = live && !judging;
  return { talk: open, addRound: open, conclude: open && !v.concludeRequested, pause: live };
}

/** "@Codex 질문" 꼴이면 그 토론자에게 질문으로 보낸다 (이름 첫 단어·종류·띄어쓰기 없는 전체 이름) */
export function parseMention(text: string, debaters: { id: string; name: string; kind: string }[]): { to?: string; body: string; unknown?: string } {
  const m = text.match(/^@(\S+)\s+([\s\S]*)$/);
  if (!m) return { body: text };
  const token = m[1]!.toLowerCase();
  const hits = debaters.filter((d) => [d.name.split(/\s|\(/)[0]!.toLowerCase(), d.kind.toLowerCase(), d.name.replace(/\s/g, '').toLowerCase()].includes(token));
  return hits.length === 1 ? { to: hits[0]!.id, body: m[2]! } : { body: text, unknown: m[1] };
}

/** 목록 묶음에서 보일 회의: 접는 묶음이면 최근 n개만 (찾는 중이거나 펼쳤으면 전부, 고른 회의는 항상 보임) */
export function visibleInGroup<T extends { id: string }>(all: T[], o: { fold?: boolean; open?: boolean; searching?: boolean; selected?: string | null; limit: number }): T[] {
  if (!o.fold || o.open || o.searching || all.length <= o.limit) return all;
  return all.filter((m, i) => i < o.limit || m.id === o.selected);
}

/** 지금 진행 중인 회의: 목록에 live로 잡힌 것, 없으면 이번 실행에서 시작해 아직 안 끝난 것 */
export function liveMeetingId(list: MeetingSummary[], live: Record<string, MeetingEvent[]>): string | undefined {
  return list.find((m) => m.status === 'live')?.id ?? Object.keys(live).find((id) => !live[id]!.some((e) => /^meeting\.(ended|failed|aborted)$/.test(e.type)));
}

/** 다른 화면에서도 보이게 메뉴에 띄울 "돌고 있는 일" (회의가 자율 모드보다 먼저) */
export function runningNow(o: { liveId?: string; liveEvents?: MeetingEvent[]; autopilot: { running: boolean; paused: boolean } }): { label: string; paused: boolean } | null {
  if (o.liveId) {
    const last = [...(o.liveEvents ?? [])].reverse().find((e) => e.type === 'owner.paused' || e.type === 'owner.resumed');
    const paused = last?.type === 'owner.paused';
    return { label: paused ? '회의 멈춤' : '회의 중', paused };
  }
  if (o.autopilot.running) return { label: o.autopilot.paused ? '자율 멈춤' : '자율 모드', paused: o.autopilot.paused };
  return null;
}

/** 창 제목: 앱이 뒤에 있어도 작업 표시줄·Alt+Tab에서 결재 대기와 돌고 있는 일이 보이게 */
export function windowTitle(pending: number, running: { label: string } | null): string {
  return ['AI 회사', pending > 0 ? `결재 ${pending}` : '', running?.label ?? ''].filter(Boolean).join(' · ');
}

/** Ctrl+Shift+P 한 번으로 멈춤/재개: 자율 모드가 돌면 자율 모드(진행 중 회의도 함께 멈춘다), 아니면 진행 중 회의 */
export function pauseToggle(o: { liveId?: string; liveEvents?: MeetingEvent[]; autopilot: { running: boolean; paused: boolean } }):
  | { target: 'autopilot'; action: 'pause' | 'resume' }
  | { target: 'meeting'; id: string; action: 'pause' | 'resume' }
  | null {
  if (o.autopilot.running) return { target: 'autopilot', action: o.autopilot.paused ? 'resume' : 'pause' };
  if (!o.liveId) return null;
  const paused = runningNow({ liveId: o.liveId, liveEvents: o.liveEvents, autopilot: o.autopilot })?.paused ?? false;
  return { target: 'meeting', id: o.liveId, action: paused ? 'resume' : 'pause' };
}
