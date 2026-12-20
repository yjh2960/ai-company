// 앱의 자율 모드: 엔진의 runAutopilot에 앱의 회의 실행기(MeetingRunner)를 끼워 돌린다. Electron에 의존하지 않는다.
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { AutopilotControl, runAutopilot, type AutopilotResult } from '../../../../packages/engine/src/autopilot.ts';
import { EventLog } from '../../../../packages/engine/src/eventlog.ts';
import { recentMeetings } from '../../../../packages/engine/src/history.ts';
import { specOf, type Company } from '../../../../packages/engine/src/org.ts';
import { makeAdapter, runFolderName } from '../../../../packages/engine/src/participants.ts';
import type { BrowserOptions } from '../../../../packages/engine/src/browser.ts';
import type { AgentAdapter } from '../../../../packages/engine/src/types.ts';
import { isDriveRoot } from '../shared/companyRules.ts';
import { buildView } from '../shared/meetingState.ts';
import type { AutopilotCommand, AutopilotEvent, AutopilotSettings, AutopilotStatus, MeetingEvent } from '../shared/types.ts';
import { meetingDebaters } from './company.ts';
import { readMeetingEvents, type MeetingRunner } from './meetings.ts';

export function validateSettings(s: AutopilotSettings): void {
  if (s.goal !== 'revenue' && s.goal !== 'improve') throw new Error('목표를 고르세요');
  if (s.brief.length > 1000) throw new Error('대표 메모는 1000자 이내로 써 주세요');
  if (!(s.hours > 0 && s.hours <= 24)) throw new Error('시간은 0~24시간이어야 합니다');
  if (!(s.maxCycles >= 1 && s.maxCycles <= 100)) throw new Error('사이클은 1~100이어야 합니다');
  if (!(s.perMeetingCalls >= 4)) throw new Error('회의 한 번의 호출 예산은 4회 이상이어야 합니다');
  if (!(s.maxCalls >= s.perMeetingCalls + 2)) throw new Error('전체 예산은 회의 한 번 예산보다 커야 합니다');
  if (!(s.maxRounds >= 1 && s.maxRounds <= 6 && s.minRounds >= 1 && s.minRounds <= s.maxRounds)) throw new Error('라운드 설정을 확인하세요');
  if (s.browser !== undefined && s.browser !== 'visible' && s.browser !== 'headless') throw new Error('웹 브라우저 설정이 잘못되었습니다');
}

export class AutopilotService {
  private current?: { controller: AbortController; done: Promise<AutopilotResult | undefined>; control: AutopilotControl; settings: AutopilotSettings; startedAt: Date; runId: string };
  private events: AutopilotEvent[] = [];

  constructor(
    private readonly deps: {
      runner: MeetingRunner;
      runsDir: string;
      makePlanner?: (spec: string, project: string, browser?: BrowserOptions) => AgentAdapter;
      now?: () => Date;
      /** 브라우저 안전 서버와 대표가 저장한 로그인 파일 (회의 실행기와 같은 것) */
      browser?: { server?: string; login?: string };
    },
  ) {}

  /** 지금 돌고 있는 실행의 기록 폴더 이름 (보고서함이 "진행 중"과 "끊김"을 가른다) */
  get runId(): string | undefined {
    return this.current?.runId;
  }

  status(): AutopilotStatus {
    return { running: Boolean(this.current), events: this.events };
  }

  async start(company: Company, s: AutopilotSettings, emit: (e: AutopilotEvent) => void, onMeetingEvent: (id: string, e: MeetingEvent) => void): Promise<void> {
    if (this.current) throw new Error('자율 모드가 이미 켜져 있습니다');
    if (this.deps.runner.liveId) throw new Error('진행 중인 회의가 끝난 뒤에 켤 수 있습니다');
    validateSettings(s);
    const chair = company.staff.find((x) => x.role === 'chair');
    const debaters = meetingDebaters(company.staff).map(specOf);
    if (!chair || debaters.length < 2) throw new Error('회사 설정에 의장과 회의 참석 직원 2명 이상이 필요합니다');
    // 드라이브 전체를 근거로 읽으면 엉뚱한 프로그램을 회사 일로 붙잡는다 (2026-12-20 셀링 스튜디오 사례)
    if (isDriveRoot(company.project)) throw new Error(`회사 프로젝트 폴더가 드라이브 전체(${company.project})라 자율 모드를 켤 수 없습니다. 인사·설정 → 인사의 "첫 실행 가이드 다시 하기"에서 프로젝트 전용 폴더로 바꾸세요.`);

    const now = this.deps.now ?? (() => new Date());
    const logDir = join(this.deps.runsDir, runFolderName(now()).replace(/-meeting$/, '-autopilot'));
    await mkdir(logDir, { recursive: true });
    this.events = [];
    const log = new EventLog(join(logDir, 'events.jsonl'), (e) => {
      this.events.push(e);
      emit(e);
    });

    const controller = new AbortController();
    controller.signal.addEventListener('abort', () => void this.deps.runner.stop());
    const control = new AutopilotControl();
    const startedAt = now();
    const make = this.deps.makePlanner ?? ((spec, project, browser) => makeAdapter(spec, { cwd: project, timeoutMs: 600_000, readFiles: true, ...(browser ? { browser } : {}) }));
    // 웹 브라우저: 안건을 고르는 메인도 쓴다 (회의에서는 토론자만, 의장은 안 씀)
    const b = this.deps.browser;
    const plannerBrowser: BrowserOptions | undefined = s.browser
      ? { mode: s.browser, ...(b?.server ? { server: b.server } : {}), ...(b?.login && existsSync(b.login) ? { login: b.login } : {}) }
      : undefined;

    const done = runAutopilot({
      planner: make(specOf(chair), company.project, plannerBrowser),
      focus: company.work,
      goal: s.goal,
      brief: s.brief,
      readableDir: company.project,
      ...(s.browser ? { browser: s.browser } : {}),
      limits: { maxCycles: s.maxCycles, maxCalls: s.maxCalls, until: new Date(now().getTime() + s.hours * 3600_000), perMeetingCalls: s.perMeetingCalls },
      recent: () => recentMeetings(this.deps.runsDir, 12),
      emit: (e) => log.emit(e.type, e),
      signal: controller.signal,
      control,
      now,
      runMeeting: async (agenda, maxCalls) => {
        const { id } = await this.deps.runner.start(
          {
            topic: agenda.topic,
            constraints: agenda.constraints,
            debaters,
            chair: specOf(chair),
            maxRounds: s.maxRounds,
            minRounds: s.minRounds,
            maxCalls,
            project: company.project,
            readFiles: true,
            origin: 'autopilot',
            why: agenda.why,
            ...(s.browser ? { browser: s.browser } : {}),
          },
          onMeetingEvent,
        );
        await this.deps.runner.settle();
        const v = buildView(await readMeetingEvents(this.deps.runsDir, id));
        return { id, calls: v.calls, adopted: v.verdict?.adopted, failed: v.phase !== 'ended' };
      },
    })
      .catch(async (e) => {
        await log.emit('autopilot.stopped', { reason: 'error', error: String(e) });
        return undefined;
      })
      .finally(() => {
        this.current = undefined;
      });
    this.current = { controller, done, control, settings: { ...s }, startedAt, runId: basename(logDir) };
  }

  /** 대표 통제: 일시정지·재개는 진행 중인 회의까지, 한도는 다음 사이클부터 */
  async control(c: AutopilotCommand): Promise<void> {
    const cur = this.current;
    if (!cur) throw new Error('자율 모드가 꺼져 있습니다');
    const live = this.deps.runner.liveId;
    switch (c.type) {
      case 'pause':
      case 'resume':
        await cur.control.act({ type: c.type });
        // 회의가 이미 판정 중이거나 끝나는 중이면 회의 쪽 일시정지는 건너뛴다
        if (live) await this.deps.runner.control(live, { type: c.type }).catch(() => undefined);
        return;
      case 'finish':
        await cur.control.act({ type: 'finish' });
        return;
      case 'adjust': {
        const next = { ...cur.settings, ...c.limits };
        validateSettings(next);
        await cur.control.act({
          type: 'adjust',
          limits: {
            maxCycles: next.maxCycles,
            maxCalls: next.maxCalls,
            perMeetingCalls: next.perMeetingCalls,
            // 시간은 자율 모드를 켠 때부터 센다
            until: new Date(cur.startedAt.getTime() + next.hours * 3600_000),
          },
        });
        cur.settings = next;
        return;
      }
    }
  }

  async stop(): Promise<void> {
    const c = this.current;
    if (!c) return;
    c.controller.abort();
    await c.done;
  }

  /** 테스트용 */
  async settle(): Promise<void> {
    await this.current?.done;
  }
}
