// 메인 프로세스와 화면이 주고받는 데이터
import type { OwnerAction } from '../../../../packages/engine/src/meeting.ts';
import type { Company, Staff } from '../../../../packages/engine/src/org.ts';

/** 엔진이 events.jsonl에 남기는 이벤트 (packages/engine/src/eventlog.ts) */
export interface MeetingEvent {
  ts: string;
  type: string;
  [key: string]: unknown;
}

/** pending·held = 결재 대기(보류 포함) · approved·changes·rejected = 결재 처리됨 */
export type MeetingStatus = 'live' | 'pending' | 'held' | 'approved' | 'changes' | 'rejected' | 'failed' | 'aborted' | 'broken';

/** 결재 이력 한 줄. undone = 바로 앞 결재 취소 */
export interface ApprovalEntry {
  decision: 'approved' | 'changes' | 'rejected' | 'held' | 'undone';
  at: string;
  comment?: string;
  /** 보류: 다시 알림 시각 */
  remindAt?: string;
  /** 수정 요청으로 다시 연 회의 */
  followUpId?: string;
  /** 맡긴 일의 코드: 승인으로 생긴 병합(merge) 또는 되돌림을 되돌린(revert) 커밋 */
  merged?: string;
  mergeKind?: 'merge' | 'revert';
  /** 결재 취소로 만든 되돌리는 커밋 */
  reverted?: string;
}

export interface ApprovalState {
  status: 'pending' | 'held' | 'approved' | 'changes' | 'rejected';
  last?: ApprovalEntry;
  /** 보류했던 건의 다시 알림 시각이 지났다 */
  remindDue?: boolean;
}

export interface ApprovalRequest {
  decision: 'approved' | 'changes' | 'rejected' | 'held';
  comment?: string;
  remindAt?: string;
}

export interface MeetingSummary {
  /** 기록 폴더 이름 (예: 20261220-013806-meeting) */
  id: string;
  topic: string;
  startedAt: string;
  status: MeetingStatus;
  rounds: number;
  adopted?: string;
  /** 자율 모드가 연 회의면 'autopilot' */
  origin?: string;
  endedAt?: string;
  /** 마지막 결재 (취소됐으면 없음) */
  approval?: ApprovalEntry;
  /** 수정 요청으로 다시 연 회의면 원래 회의 id */
  revisionOf?: string;
  /** 메인에게 맡긴 일 (회의가 아님) */
  mode?: 'task';
}

export interface StartOptions {
  mode?: undefined;
  topic: string;
  constraints: string[];
  /** "종류:모델" (예: claude:sonnet) */
  debaters: string[];
  chair: string;
  maxRounds: number;
  minRounds: number;
  maxCalls: number;
  /** AI가 근거로 읽는 프로젝트 폴더 */
  project: string;
  readFiles: boolean;
  /** 토론자가 쓰는 웹 브라우저 (없으면 끔). 의장은 쓰지 않는다 */
  browser?: BrowserMode;
  /** 자율 모드가 연 회의 */
  origin?: 'owner' | 'autopilot';
  why?: string;
  /** 수정 요청으로 다시 여는 원래 회의 id */
  revisionOf?: string;
}

/** 메인에게 맡기기: 메인(의장)이 직원들에게 나눠 지시하고, 결과를 검토해 틀린 것은 다시 고치게 한 뒤 보고한다 */
export interface TaskStartOptions {
  mode: 'task';
  /** 맡길 일 */
  topic: string;
  constraints: string[];
  /** 메인 AI "종류:모델" */
  chair: string;
  workers: { name: string; role: string; spec: string }[];
  /** 직원 한 명에게 "다시 고쳐"를 보낼 수 있는 횟수 */
  maxRevisions: number;
  maxCalls: number;
  project: string;
  readFiles: boolean;
  /** 직원이 쓰는 웹 브라우저 (없으면 끔). 메인과 코드 담당은 쓰지 않는다 */
  browser?: BrowserMode;
  origin?: 'owner' | 'autopilot';
  revisionOf?: string;
}

/** AI 직원의 웹 브라우저: 보이는 창 또는 창 없이 */
export type BrowserMode = 'visible' | 'headless';

/** 대표가 AI 브라우저 로그인 창에서 저장한 로그인 (인사·설정 > 안전·연결) */
export interface BrowserLoginStatus {
  saved: boolean;
  savedAt?: string;
  /** 쿠키·사이트 저장소가 있는 사이트 (google.com처럼 묶은 이름) */
  sites: string[];
}

/** 회의 또는 맡기기 */
export type RunOptions = StartOptions | TaskStartOptions;

export interface AutopilotSettings {
  /** revenue: 돈 버는 방법 찾기 · improve: 프로젝트(앱) 개선 */
  goal: 'revenue' | 'improve';
  /** 대표 메모: 예산·선호·피할 것 */
  brief: string;
  hours: number;
  maxCycles: number;
  maxCalls: number;
  perMeetingCalls: number;
  maxRounds: number;
  minRounds: number;
  /** 웹 브라우저 (없으면 끔): 안건을 고르는 메인과 회의 토론자가 쓴다 (대표 결정 2026-12-21) */
  browser?: BrowserMode;
}

/** 자율 모드 통제. adjust는 다음 사이클부터 적용 (시간은 켠 때부터 셈) */
export type AutopilotCommand =
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'finish' }
  | { type: 'adjust'; limits: Partial<Pick<AutopilotSettings, 'hours' | 'maxCycles' | 'maxCalls' | 'perMeetingCalls'>> };

export interface AutopilotEvent {
  ts: string;
  type: string;
  [key: string]: unknown;
}

export interface AutopilotStatus {
  running: boolean;
  events: AutopilotEvent[];
}

/** 업무 상태. doing·review는 AI 구현(main/work.ts)이 채운다 */
export type TicketStatus = 'todo' | 'doing' | 'review' | 'done' | 'cancelled';

export interface Ticket {
  /** T-001 */
  id: string;
  title: string;
  status: TicketStatus;
  /** 대기 칸 안의 순서 (작을수록 먼저) */
  order: number;
  /** 이 업무가 나온 회의 (승인된 결정의 할 일 초안) */
  meetingId?: string;
  topic?: string;
  assignee?: string;
  reviewer?: string;
  /** 대표가 중단 */
  stopped?: boolean;
  createdAt: string;
  doneAt?: string;
  /** approval = 결정 승인 때 할 일 초안에서, owner = 대표가 직접 추가 */
  by: 'approval' | 'owner';
  log: { at: string; text: string }[];
  /** 구현 단계: AI가 별도 작업 폴더(git worktree)에서 한 일 */
  work?: TicketWork;
}

/**
 * running: 담당이 고치는 중 · reviewing: 리뷰어가 검토 중 · ready: 대표 병합 결재 대기
 * failed: 실패(다시 맡길 수 있음) · merged: 프로젝트에 반영됨 · discarded: 대표가 버림
 */
export type WorkState = 'running' | 'reviewing' | 'ready' | 'failed' | 'merged' | 'discarded';

export interface TicketWork {
  state: WorkState;
  /** ai-work/t-001 */
  branch: string;
  /** 작업 폴더 (git worktree) */
  dir: string;
  /** 작업을 시작한 원본 커밋 */
  base: string;
  implementer: string;
  reviewerName: string;
  startedAt: string;
  endedAt?: string;
  /** 담당의 작업 보고 */
  report?: string;
  files?: { path: string; added: number; removed: number }[];
  /** 바뀐 내용 (길면 잘라서) */
  diff?: string;
  commit?: string;
  review?: { ok: boolean; summary: string; issues: string[] };
  error?: string;
  /** 병합 커밋 */
  merged?: string;
}

export type TicketAction =
  | { type: 'add'; title: string }
  | { type: 'move'; id: string; dir: 'up' | 'down' }
  | { type: 'assign'; id: string; assignee?: string; reviewer?: string }
  | { type: 'stop'; id: string }
  | { type: 'resume'; id: string }
  /** 대표가 직접 처리해 완료 */
  | { type: 'complete'; id: string; note?: string }
  | { type: 'reopen'; id: string };

/** 보고서함 문서 종류: 결정 문서(회의마다), 자율 모드 기록(실행마다), 작업 보고서(reports 폴더의 md) */
export type DocKind = 'decision' | 'autopilot' | 'report';

export interface DocSummary {
  /** decision:회의id · autopilot:실행id · report:파일이름 */
  id: string;
  kind: DocKind;
  title: string;
  summary: string;
  at: string;
  author: string;
  /** 결정 문서의 결재 상태 */
  status?: MeetingStatus;
  meetingId?: string;
  /** 원본 파일을 찾을 수 없음 */
  missing?: boolean;
  /** 검색어가 나온 부분 */
  match?: string;
}

export interface DocDetail extends DocSummary {
  markdown: string;
}

export type { UsageRow, UsageSummary } from './usage.ts';

/** 회의 사용량 + 자율 모드의 안건 찾기 호출 (회의 밖이라 따로 셈) */
export type UsageReport = import('./usage.ts').UsageSummary & { planCalls: number };

/** Windows 알림 종류별 켜기·끄기 (인사·설정 > 화면) */
export interface NotifyPrefs {
  /** 회의가 끝나 결재할 결론이 생김 */
  approval: boolean;
  /** 보류했던 결재를 다시 볼 시간 */
  reminder: boolean;
  /** 자율 모드가 멈춤 */
  autopilot: boolean;
}

export interface AppInfo {
  repoRoot: string;
  runsDir: string;
  defaultProject: string;
}

export type { Company, MeetingRules, PersonnelEntry, Role, Staff } from '../../../../packages/engine/src/org.ts';
export type { OwnerAction } from '../../../../packages/engine/src/meeting.ts';

/** 이 PC에서 확인한 AI 도구 연결 상태 */
export interface AgentStatus {
  kind: string;
  ok: boolean;
  version?: string;
  error?: string;
  models: string[];
  /** 로컬 AI 서버 (Strata, Ollama, LM Studio) */
  local?: boolean;
  /** 연결은 되지만 대표가 알아야 할 제약 (예: Codex가 파일을 못 읽음) */
  warning?: string;
}

export interface ProposeRequest {
  work: string;
  chair: { kind: string; model: string };
  project: string;
}

export interface OrgProposal {
  staff: Staff[];
  summary: string;
  /** 엔진이 제안을 고친 내용 (쓸 수 없는 AI 제외 등) */
  fixes: string[];
}

/** preload가 화면에 열어 주는 API */
export interface DesktopApi {
  info(): Promise<AppInfo>;
  listMeetings(): Promise<MeetingSummary[]>;
  meetingEvents(id: string): Promise<MeetingEvent[]>;
  /** 회의 또는 메인에게 맡기기 (opts.mode === 'task') */
  startMeeting(opts: RunOptions): Promise<{ id: string }>;
  stopMeeting(): Promise<void>;
  /** 진행 중인 회의에 대표가 개입한다 (지시·질문·라운드 추가·지금 결론·일시정지·재개) */
  controlMeeting(id: string, action: OwnerAction): Promise<void>;
  /** 실패·중단·끊긴 회의를 같은 안건으로 다시 연다 */
  rerunMeeting(id: string): Promise<{ id: string }>;
  /** 결재함 */
  decide(id: string, request: ApprovalRequest): Promise<ApprovalEntry>;
  undoDecision(id: string): Promise<ApprovalEntry>;
  decisionDoc(id: string): Promise<string>;
  /** 보고서함 */
  listDocs(query?: string): Promise<DocSummary[]>;
  readDoc(id: string): Promise<DocDetail>;
  usageSummary(): Promise<UsageReport>;
  /** 파일 위치 열기 (탐색기) */
  revealDoc(id: string): Promise<void>;
  /** 업무 보드 */
  listTickets(): Promise<Ticket[]>;
  /** 구현 단계: 담당 AI에게 맡기기 · 중단 · 병합(대표 결재) · 버리기 */
  startWork(id: string): Promise<Ticket[]>;
  stopWork(id: string): Promise<void>;
  mergeWork(id: string): Promise<Ticket[]>;
  discardWork(id: string): Promise<Ticket[]>;
  onTicketsChanged(cb: () => void): () => void;
  actOnTicket(a: TicketAction): Promise<Ticket[]>;
  getNotifyPrefs(): Promise<NotifyPrefs>;
  setNotifyPrefs(p: NotifyPrefs): Promise<NotifyPrefs>;
  /** 알림을 누르면 그 결재 건을 연다 */
  onOpenApproval(cb: (id: string) => void): () => void;
  pickFolder(): Promise<string | null>;
  /** AI 브라우저 로그인: 상태 · 로그인 창 열기(창을 닫으면 저장된 상태로 끝남) · 지우기 */
  browserLoginStatus(): Promise<BrowserLoginStatus>;
  openBrowserLogin(): Promise<BrowserLoginStatus>;
  clearBrowserLogin(): Promise<BrowserLoginStatus>;
  onMeetingEvent(cb: (id: string, event: MeetingEvent) => void): () => void;
  /** 첫 실행 가이드 */
  getCompany(): Promise<Company | null>;
  detectAgents(): Promise<AgentStatus[]>;
  proposeOrg(req: ProposeRequest): Promise<OrgProposal>;
  saveCompany(company: Company): Promise<void>;
  /** 자율 모드 */
  autopilotStatus(): Promise<AutopilotStatus>;
  startAutopilot(settings: AutopilotSettings): Promise<void>;
  stopAutopilot(): Promise<void>;
  controlAutopilot(c: AutopilotCommand): Promise<void>;
  onAutopilotEvent(cb: (e: AutopilotEvent) => void): () => void;
}
