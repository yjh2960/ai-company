// 메인 프로세스의 회의 서비스: 회의 실행(엔진 라이브러리 직접 호출)과 기록 읽기. Electron에 의존하지 않는다.
import { existsSync, statSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MeetingControl, type OwnerAction, runMeeting } from '../../../../packages/engine/src/meeting.ts';
import { runDelegation, type CodeHooks } from '../../../../packages/engine/src/delegate.ts';
import { ClaudeAdapter } from '../../../../packages/engine/src/adapters/claude.ts';
import { GeminiAdapter } from '../../../../packages/engine/src/adapters/gemini.ts';
import { CodexAdapter } from '../../../../packages/engine/src/adapters/codex.ts';
import { codexSandbox, type CodexSandbox } from '../../../../packages/engine/src/adapters/codexSandbox.ts';
import { runProcess } from '../../../../packages/engine/src/process.ts';
import { commitWorkspace, createWorkspace, removeWorkspace } from './taskWorkspace.ts';
import type { Git } from './work.ts';
import { makeAdapter, makeParticipant, runFolderName, type ParticipantOptions } from '../../../../packages/engine/src/participants.ts';
import type { Participant } from '../../../../packages/engine/src/types.ts';
import { validateProjectFolder } from '../shared/companyRules.ts';
import { buildView } from '../shared/meetingState.ts';
import type { ApprovalEntry, MeetingEvent, MeetingStatus, MeetingSummary, RunOptions, StartOptions, TaskStartOptions } from '../shared/types.ts';
import { approvalState, readApproval } from './approvals.ts';

const ID = /^[\w-]+$/;

export function parseEvents(text: string): MeetingEvent[] {
  return text.split(/\r?\n/).flatMap((line) => {
    if (!line.trim()) return [];
    try {
      return [JSON.parse(line) as MeetingEvent];
    } catch {
      return [];
    }
  });
}

/** 읽은 기록을 파일 크기·수정 시각과 함께 기억한다: 목록을 자주 새로 읽어도 바뀐 파일만 다시 읽는다 */
const cache = new Map<string, { size: number; mtimeMs: number; events: MeetingEvent[] }>();

export async function readMeetingEvents(runsDir: string, id: string): Promise<MeetingEvent[]> {
  if (!ID.test(id)) throw new Error(`잘못된 회의 id: ${id}`);
  const file = join(runsDir, id, 'events.jsonl');
  if (!existsSync(file)) return [];
  const { size, mtimeMs } = statSync(file);
  const hit = cache.get(file);
  if (hit && hit.size === size && hit.mtimeMs === mtimeMs) return hit.events;
  const events = parseEvents(await readFile(file, 'utf8'));
  cache.set(file, { size, mtimeMs, events });
  return events;
}

function statusOf(events: MeetingEvent[], live: boolean): MeetingStatus {
  // 종료 이벤트가 먼저다: 끝난 직후에는 실행기가 아직 이 회의를 진행 중으로 들고 있다
  const last = events.findLast((e) => e.type === 'meeting.ended' || e.type === 'meeting.failed' || e.type === 'meeting.aborted');
  if (last?.type === 'meeting.ended') return 'pending';
  if (last?.type === 'meeting.failed') return 'failed';
  if (last?.type === 'meeting.aborted') return 'aborted';
  return live ? 'live' : 'broken';
}

/** runs/ 아래 회의 기록 목록 (최근 것 먼저) */
export async function listMeetings(runsDir: string, liveId?: string): Promise<MeetingSummary[]> {
  if (!existsSync(runsDir)) return [];
  const ids = (await readdir(runsDir)).filter((d) => ID.test(d) && statSync(join(runsDir, d)).isDirectory());
  const out: MeetingSummary[] = [];
  for (const id of ids) {
    const events = await readMeetingEvents(runsDir, id);
    const v = buildView(events);
    if (!v.agenda) continue;
    let status = statusOf(events, id === liveId);
    let approval: ApprovalEntry | undefined;
    if (status === 'pending') {
      const a = approvalState(await readApproval(runsDir, id));
      status = a.status;
      approval = a.last;
    }
    const agenda = v.agenda as { origin?: string; revisionOf?: string; mode?: string };
    out.push({
      id,
      topic: v.agenda.topic,
      startedAt: v.startedAt ?? '',
      status,
      rounds: v.rounds.length,
      adopted: v.verdict?.adopted,
      origin: agenda.origin,
      endedAt: v.endedAt,
      ...(approval ? { approval } : {}),
      ...(agenda.revisionOf ? { revisionOf: agenda.revisionOf } : {}),
      ...(agenda.mode === 'task' ? { mode: 'task' as const } : {}),
    });
  }
  return out.sort((a, b) => b.id.localeCompare(a.id));
}

export interface RunnerConfig {
  runsDir: string;
  rolesDir: string;
  timeoutMs?: number;
  now?: () => Date;
  /** 테스트에서 가짜 AI로 바꿔 끼우기 위한 자리 */
  participant?: (id: string, spec: string, opts: ParticipantOptions) => Participant;
  /** AI 회사 브라우저 안전 서버(browser-mcp.mjs) 위치: 엔진을 묶어 실행하면 엔진이 스스로 찾지 못한다 */
  browserServer?: string;
  /** 대표가 AI 브라우저 로그인 창에서 저장한 로그인 파일. 있으면 브라우저를 켠 직원이 이 로그인으로 본다 */
  browserLogin?: string;
  /** 맡기기 코드 작업용 (테스트에서 바꿔 끼운다) */
  git?: Git;
  coder?: (spec: string, dir: string, id: string, name: string) => Participant;
  mainReviewer?: (spec: string, dir: string) => Participant;
  /** Codex 격리 방식 (테스트에서 바꿔 끼운다) */
  codexSandbox?: () => Promise<CodexSandbox>;
}

const ROLES = ['developer', 'reviewer', 'pm'];

/** 맡기기에서 코드를 고칠 수 있는 AI: 작업 폴더 밖 쓰기·비밀 파일·위험한 명령이 막히는 것을 실제로 확인했다 (2026-12-20) */
export const CODER_KINDS = ['claude', 'gemini', 'codex'];

/** 코드 담당 후보 직원 id: Codex는 Windows MXC 격리가 될 때만 (안 되면 작업 폴더 밖을 막지 못한다) */
export function coderIds(workers: { spec: string }[], codexMxc: boolean): string[] {
  return workers.flatMap((w, i) => {
    const kind = w.spec.split(':')[0]!;
    return CODER_KINDS.includes(kind) && (kind !== 'codex' || codexMxc) ? [`worker-${i + 1}`] : [];
  });
}

function defaultCoder(spec: string, dir: string, id: string, name: string, timeoutMs: number): Participant {
  const [kind, ...model] = spec.split(':');
  const opts = { cwd: dir, readFiles: true, write: true, timeoutMs: Math.max(timeoutMs, 1_800_000) };
  const adapter = kind === 'gemini' ? new GeminiAdapter(model.join(':'), opts) : kind === 'codex' ? new CodexAdapter(model.join(':'), opts) : new ClaudeAdapter(model.join(':'), opts);
  return { id, name, adapter };
}

/** 메인의 코드 검토: Claude면 작업 폴더에서 명령 실행(위험 명령은 막힘), 아니면 읽기만 */
function defaultMainReviewer(spec: string, dir: string, timeoutMs: number): Participant {
  const [kind, ...model] = spec.split(':');
  const adapter = kind === 'claude' ? new ClaudeAdapter(model.join(':'), { cwd: dir, readFiles: true, shell: true, timeoutMs }) : makeAdapter(spec, { cwd: dir, readFiles: true, timeoutMs });
  return { id: 'chair', name: '메인', adapter };
}

/** 메인에게 맡기기 검증: 일할 직원 1~6명, 다시 고치게 하는 횟수 0~3, 예산은 한 바퀴(지시·직원·검토·보고)는 돌 만큼 */
export function validateTask(o: TaskStartOptions): void {
  if (!String(o.topic ?? '').trim()) throw new Error('맡길 일을 입력하세요');
  if (o.topic.length > 4000) throw new Error('맡길 일은 4000자 이내로 써 주세요');
  if (!Array.isArray(o.workers) || o.workers.length < 1 || o.workers.length > 6) throw new Error('일할 직원은 1~6명이어야 합니다');
  for (const w of o.workers) if (!w?.name || !/^[\w-]+:.+$/.test(String(w.spec)) || !ROLES.includes(w.role)) throw new Error('직원 정보가 잘못되었습니다');
  if (!Number.isInteger(o.maxRevisions) || o.maxRevisions < 0 || o.maxRevisions > 3) throw new Error('다시 고치게 하는 횟수는 0~3이어야 합니다');
  const min = o.workers.length + 3;
  if (!(o.maxCalls >= min)) throw new Error(`맡기기 예산은 최소 ${min}회입니다 (지시 1 + 직원 ${o.workers.length} + 검토 1 + 보고 1)`);
  validateProjectFolder(o.project);
  if (!existsSync(o.project) || !statSync(o.project).isDirectory()) throw new Error(`프로젝트 폴더가 없습니다: ${o.project}`);
}

export function validateStart(o: StartOptions): void {
  if (!o.topic.trim()) throw new Error('안건을 입력하세요');
  if (o.debaters.length < 2 || o.debaters.length > 4) throw new Error('토론자는 2~4명이어야 합니다');
  if (o.maxRounds < 1 || o.maxRounds > 6) throw new Error('최대 라운드는 1~6이어야 합니다');
  if (o.minRounds < 1 || o.minRounds > o.maxRounds) throw new Error('최소 라운드는 1 이상, 최대 라운드 이하여야 합니다');
  if (o.maxCalls < o.debaters.length + 2) throw new Error(`회의 예산은 최소 ${o.debaters.length + 2}회입니다`);
  validateProjectFolder(o.project);
  if (!existsSync(o.project) || !statSync(o.project).isDirectory()) throw new Error(`프로젝트 폴더가 없습니다: ${o.project}`);
}

/** 한 번에 회의 하나만 진행한다. */
const ACTIONS = ['instruct', 'ask', 'add_round', 'conclude', 'pause', 'resume'];

/** 화면에서 넘어온 개입 요청 검증 (IPC로 들어오는 값이라 모양부터 본다) */
export function validateAction(a: OwnerAction): void {
  if (!a || !ACTIONS.includes(a.type)) throw new Error('알 수 없는 개입입니다');
  if (a.type === 'instruct' || a.type === 'ask') {
    if (typeof a.text !== 'string' || !a.text.trim()) throw new Error('내용을 입력하세요');
    if (a.text.length > 2000) throw new Error('2000자 이내로 써 주세요');
  }
  if (a.type === 'ask' && typeof a.to !== 'string') throw new Error('질문할 직원을 고르세요');
}

export class MeetingRunner {
  private current?: { id: string; controller: AbortController; done: Promise<void>; control: MeetingControl };

  constructor(private readonly cfg: RunnerConfig) {}

  get liveId(): string | undefined {
    return this.current?.id;
  }

  async start(o: RunOptions, onEvent: (id: string, e: MeetingEvent) => void): Promise<{ id: string }> {
    if (this.current) throw new Error('이미 진행 중인 회의가 있습니다');
    if (o.mode === 'task') validateTask(o);
    else validateStart(o);
    if (o.browser !== undefined && o.browser !== 'visible' && o.browser !== 'headless') throw new Error('웹 브라우저 설정이 잘못되었습니다');
    const make = this.cfg.participant ?? makeParticipant;
    const opts: ParticipantOptions = { cwd: o.project, timeoutMs: this.cfg.timeoutMs ?? 600_000, readFiles: o.readFiles };
    // 웹 브라우저는 토론자·직원만: 의장(판정)·메인(지시·검토)과 코드 담당은 쓰지 않는다
    // 저장된 로그인은 Codex를 포함해 브라우저를 켠 직원 모두에게 준다 (Codex가 파일을 읽을 수 있다는 위험을 듣고 대표 결정 2026-12-20)
    const login = this.cfg.browserLogin && existsSync(this.cfg.browserLogin) ? { login: this.cfg.browserLogin } : {};
    const staffOpts: ParticipantOptions = o.browser ? { ...opts, browser: { mode: o.browser, ...(this.cfg.browserServer ? { server: this.cfg.browserServer } : {}), ...login } } : opts;
    const chair = make('chair', o.chair, opts);
    // 같은 초에 회의가 이어서 열려도 기록이 섞이지 않게 겹치면 번호를 붙인다
    const base = runFolderName((this.cfg.now ?? (() => new Date()))());
    let id = base;
    for (let n = 2; existsSync(join(this.cfg.runsDir, id)); n++) id = `${base}-${n}`;
    const controller = new AbortController();
    const control = new MeetingControl();

    const code = o.mode === 'task' ? await this.codeHooks(o, id, opts.timeoutMs) : undefined;
    const run =
      o.mode === 'task'
        ? runDelegation({
            ...(code ? { code } : {}),
            task: o.topic.trim(),
            constraints: o.constraints.map((c) => c.trim()).filter(Boolean),
            readableDir: o.readFiles ? o.project : undefined,
            origin: o.origin ?? 'owner',
            // 화면에는 직원 이름으로 보인다
            main: chair,
            workers: o.workers.map((w, i) => ({ participant: { ...make(`worker-${i + 1}`, w.spec, staffOpts), name: w.name }, role: w.role })),
            ...(o.browser ? { browser: o.browser } : {}),
            maxRevisions: o.maxRevisions,
            maxCalls: o.maxCalls,
            rolesDir: this.cfg.rolesDir,
            outDir: join(this.cfg.runsDir, id),
            signal: controller.signal,
            control,
            onEvent: (e) => onEvent(id, e as MeetingEvent),
            ...(o.revisionOf ? { revisionOf: o.revisionOf } : {}),
          })
        : runMeeting({
            agenda: {
              topic: o.topic.trim(),
              constraints: o.constraints.map((c) => c.trim()).filter(Boolean),
              readableDir: o.readFiles ? o.project : undefined,
              origin: o.origin ?? 'owner',
              ...(o.why ? { why: o.why } : {}),
              ...(o.revisionOf ? { revisionOf: o.revisionOf } : {}),
              ...(o.browser ? { browser: o.browser } : {}),
            },
            chair,
            debaters: o.debaters.map((spec, i) => make(`debater-${i + 1}`, spec, staffOpts)),
            maxRounds: o.maxRounds,
            minRounds: o.minRounds,
            maxCalls: o.maxCalls,
            rolesDir: this.cfg.rolesDir,
            outDir: join(this.cfg.runsDir, id),
            signal: controller.signal,
            control,
            onEvent: (e) => onEvent(id, e as MeetingEvent),
          });
    const done = run
      .then(() => undefined)
      .catch(() => undefined) // 실패·중단은 events.jsonl의 meeting.failed / meeting.aborted 로 남는다
      .finally(() => {
        if (this.current?.id === id) this.current = undefined;
      });

    this.current = { id, controller, done, control };
    return { id };
  }

  /**
   * 맡기기의 코드 작업 (대표 결정 2026-12-20): 프로젝트가 git 저장소이고 파일 읽기가 켜져 있으면,
   * 쓰기 범위를 확인한 Claude·Gemini·Codex(MXC일 때) 직원 중 메인이 고른 1명이 작업 폴더에서 고치고, 메인은 그 폴더에서 명령을 돌려 검토한다.
   */
  private async codeHooks(o: TaskStartOptions, id: string, timeoutMs: number): Promise<CodeHooks | undefined> {
    const git = this.cfg.git ?? ((args: string[], cwd: string) => runProcess('git', args, { cwd, timeoutMs: 120_000 }));
    const hasCodex = o.workers.some((w) => w.spec.startsWith('codex:'));
    const coders = coderIds(o.workers, hasCodex && (await (this.cfg.codexSandbox ?? codexSandbox)()) === 'mxc');
    if (!o.readFiles || !coders.length) return undefined;
    if ((await git(['rev-parse', '--show-toplevel'], o.project)).code !== 0) return undefined;
    let ws: { dir: string; branch: string; base: string } | undefined;
    const worker = (wid: string) => o.workers[Number(wid.split('-')[1]) - 1]!;
    return {
      coders,
      prepare: async () => (ws = await createWorkspace(git, o.project, this.cfg.runsDir, id)),
      makeCoder: (wid, dir) => this.cfg.coder?.(worker(wid).spec, dir, wid, worker(wid).name) ?? defaultCoder(worker(wid).spec, dir, wid, worker(wid).name, timeoutMs),
      makeMainReviewer: (dir) => this.cfg.mainReviewer?.(o.chair, dir) ?? defaultMainReviewer(o.chair, dir, timeoutMs),
      commit: (dir, message) => commitWorkspace(git, dir, ws!.base, message, 'AI 직원'),
      discard: async () => {
        if (ws) await removeWorkspace(git, o.project, ws, 'force');
      },
    };
  }

  /** 진행 중인 회의에 대표가 개입한다. 끝났거나 다른 회의면 거절한다. */
  async control(id: string, a: OwnerAction): Promise<void> {
    const c = this.current;
    if (!c || c.id !== id) throw new Error('진행 중인 회의가 아닙니다');
    validateAction(a);
    await c.control.act(a);
  }

  /** 진행 중인 회의를 멈춘다: 실행 중인 AI 프로세스까지 종료된다. */
  async stop(): Promise<void> {
    const c = this.current;
    if (!c) return;
    c.controller.abort();
    await c.done;
  }

  /** 진행 중인 회의가 끝날 때까지 기다린다 (자율 모드·테스트용). */
  async settle(): Promise<void> {
    await this.current?.done;
  }
}

/** 회의 기록 → 같은 안건·같은 직원·같은 규칙으로 다시 여는 옵션. 덧붙일 제약을 받는다. */
export function optionsFromMeeting(id: string, events: MeetingEvent[], defaultProject: string, extraConstraints: string[] = []): RunOptions {
  const v = buildView(events);
  if (!v.agenda || !v.chair) throw new Error('회의 기록이 온전하지 않아 다시 열 수 없습니다');
  const spec = (p: { kind: string; model: string }) => `${p.kind}:${p.model}`;
  // 맡긴 일은 같은 메인·같은 직원에게 다시 맡긴다
  if (v.agenda.mode === 'task')
    return {
      mode: 'task',
      topic: v.agenda.topic,
      constraints: [...v.agenda.constraints, ...extraConstraints],
      chair: spec(v.chair),
      workers: v.debaters.map((d) => ({ name: d.name, role: d.role ?? 'developer', spec: spec(d) })),
      maxRevisions: Math.max(0, Math.min(3, (v.maxRounds || 3) - 1)),
      maxCalls: v.maxCalls ?? 20,
      project: v.agenda.readableDir ?? defaultProject,
      readFiles: Boolean(v.agenda.readableDir),
      ...(v.agenda.browser ? { browser: v.agenda.browser } : {}),
      origin: 'owner',
      revisionOf: id,
    };
  return {
    topic: v.agenda.topic,
    constraints: [...v.agenda.constraints, ...extraConstraints],
    debaters: v.debaters.map(spec),
    chair: spec(v.chair),
    maxRounds: v.maxRounds || 2,
    minRounds: Math.min(v.minRounds || 1, v.maxRounds || 2),
    maxCalls: v.maxCalls ?? 20,
    project: v.agenda.readableDir ?? defaultProject,
    readFiles: Boolean(v.agenda.readableDir),
    ...(v.agenda.browser ? { browser: v.agenda.browser } : {}),
    origin: 'owner',
    revisionOf: id,
  };
}

/** 실패·중단·끊긴 회의를 같은 안건으로 다시 연다. 끊긴 회의 중 대표 지시는 제약으로 이어 붙인다. */
export async function rerunMeeting(runner: MeetingRunner, runsDir: string, id: string, defaultProject: string, onEvent: (id: string, e: MeetingEvent) => void): Promise<{ id: string }> {
  if (runner.liveId === id) throw new Error('진행 중인 회의입니다');
  const events = await readMeetingEvents(runsDir, id);
  if (events.some((e) => e.type === 'meeting.ended')) throw new Error('끝난 회의는 결재함의 수정 요청으로 다시 엽니다');
  const notes = events.filter((e) => e.type === 'owner.instruction').map((e) => `회의 중 대표 지시: ${String(e.text)}`);
  return runner.start(optionsFromMeeting(id, events, defaultProject, notes), onEvent);
}
