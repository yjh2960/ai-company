// 자율 모드: 메인 AI가 다음 안건(수익 찾기 또는 앱 개선)을 스스로 찾고 → 회의 → 결론은 대표 결재 대기 → 반복.
// 코드를 직접 고치거나 병합하지 않고, 결제·계정·외부 게시도 하지 않는다. 멈춤 조건: 중단 신호, 시간, 호출 예산, 사이클 수, 연속 실패, "할 일 없음".
import type { PastMeeting } from './history.ts';
import { parseJsonObject } from './json.ts';
import type { Agenda } from './prompts.ts';
import type { AgentAdapter } from './types.ts';

export interface AutopilotLimits {
  maxCycles: number;
  /** 계획 + 회의를 합친 전체 AI 호출 상한 */
  maxCalls: number;
  /** 이 시각이 지나면 새 사이클을 시작하지 않는다 */
  until: Date;
  /** 회의 한 번의 호출 상한 */
  perMeetingCalls: number;
}

export interface PlannedAgenda extends Agenda {
  why: string;
  category: string;
}

export interface MeetingOutcome {
  id: string;
  calls: number;
  adopted?: string;
  failed?: boolean;
}

/** revenue: 실제로 돈을 버는 방법 찾기 · improve: 프로젝트(앱) 개선 */
export type AutopilotGoal = 'revenue' | 'improve';

export interface AutopilotOptions {
  /** 안건을 찾는 메인 AI (의장) */
  planner: AgentAdapter;
  /** 회사가 맡은 일 (첫 실행 가이드) */
  focus: string;
  goal?: AutopilotGoal;
  /** 대표 메모: 예산·선호·피할 것 */
  brief?: string;
  readableDir?: string;
  /** 웹 브라우저: 안건을 고르는 메인(planner)과 회의 토론자가 쓴다 (앱이 planner·회의에 붙이고, 여기서는 안내와 기록만) */
  browser?: 'visible' | 'headless';
  limits: AutopilotLimits;
  /** 안건 하나로 회의를 열고 끝날 때까지 기다린다 */
  runMeeting: (agenda: PlannedAgenda, maxCalls: number) => Promise<MeetingOutcome>;
  recent: () => Promise<PastMeeting[]>;
  emit: (e: { type: string; [k: string]: unknown }) => void | Promise<void>;
  signal?: AbortSignal;
  now?: () => Date;
  /** 대표 통제 (일시정지·재개·한도 조정·이번 회의 뒤 멈추기) */
  control?: AutopilotControl;
}

/** 대표가 자율 모드를 도중에 통제하는 방법 */
export type AutopilotAction =
  | { type: 'pause' }
  | { type: 'resume' }
  /** 지금 회의까지만 하고 멈춘다 */
  | { type: 'finish' }
  /** 다음 사이클부터 새 한도를 쓴다 */
  | { type: 'adjust'; limits: Partial<AutopilotLimits> };

export class AutopilotControl {
  handler?: (a: AutopilotAction) => Promise<void>;
  async act(a: AutopilotAction): Promise<void> {
    if (!this.handler) throw new Error('자율 모드가 꺼져 있습니다');
    await this.handler(a);
  }
}

export type StopReason = 'aborted' | 'deadline' | 'budget' | 'cycles' | 'failures' | 'nothing-to-do' | 'finished';

/** 한도 조정 값 검증: 숫자는 1 이상 정수, 시각은 올바른 날짜 */
export function cleanLimits(l: Partial<AutopilotLimits>): Partial<AutopilotLimits> {
  const out: Partial<AutopilotLimits> = {};
  for (const k of ['maxCycles', 'maxCalls', 'perMeetingCalls'] as const) {
    if (l[k] === undefined) continue;
    const n = Number(l[k]);
    if (!Number.isInteger(n) || n < 1) throw new Error(`${k}는 1 이상의 정수여야 합니다`);
    out[k] = n;
  }
  if (l.perMeetingCalls !== undefined && out.perMeetingCalls! < 4) throw new Error('회의 한 번의 호출 예산은 4회 이상이어야 합니다');
  if (l.until !== undefined) {
    const d = new Date(l.until);
    if (Number.isNaN(d.getTime())) throw new Error('끝낼 시각이 올바르지 않습니다');
    out.until = d;
  }
  return out;
}

export interface AutopilotResult {
  cycles: number;
  calls: number;
  reason: StopReason;
  meetings: string[];
}

const CATEGORIES: Record<AutopilotGoal, string[]> = {
  revenue: ['아이디어', '검증', '실행 계획', '첫 결과물', '일하는 방식'],
  improve: ['기능', '코드 품질', '테스트', '디자인', '일하는 방식'],
};

/** 수익 안건 회의에 늘 붙는 제약: 결론의 형식과, 돈·외부와 엮이는 일은 대표 결재로 */
export const REVENUE_CONSTRAINTS = [
  '결론에 예상 수익, 드는 비용, 첫 단계, 수익이 나는지 확인할 방법을 넣을 것',
  '시장 규모·가격·경쟁 같은 숫자는 근거가 없으면 "추정"으로 표시할 것',
  '결제, 계정 만들기, 외부 게시, 지출이 필요한 일은 "대표 결재 필요"로 따로 적을 것',
];

const REVENUE_RULES = `- 단계: 아이디어 발굴 → 검증(누가 왜 돈을 낼지, 경쟁, 가격) → 실행 계획(첫 주에 할 일, 비용) → 첫 결과물(AI 직원이 만들 수 있는 것: 판매 문구, 기능 명세, 코드, 콘텐츠).
- 최근 회의에서 채택된 아이디어가 있으면 새 아이디어보다 그 다음 단계를 먼저 고르세요. 같은 아이디어를 처음부터 다시 다루지 마세요.
- AI 직원이 실제로 만들 수 있고, 적은 비용으로 빨리 첫 수익을 확인할 수 있는 쪽을 고르세요.
- 시장 숫자는 확인할 방법이 없으면 "추정"으로 두고, 대표가 확인할 방법을 적으세요.
- 하지 않을 것: 불법, 속이는 일(가짜 후기·스팸·사칭), 도박, 투자·코인 매매, 남의 저작물 무단 사용, 플랫폼 약관 위반.
- 결제, 계정 만들기, 외부 게시, 돈이 드는 일은 직접 하지 않고 대표 결재 항목으로만 제안하세요.`;

const IMPROVE_RULES = `- 최근 회의와 겹치지 않을 것.
- 결론은 대표 결재를 기다립니다. 결재 없이 실행되는 일(삭제, push, 설치)을 전제로 하지 마세요.`;

const norm = (s: string) => s.replace(/\s+/g, '').toLowerCase();

export interface PlanInput {
  focus: string;
  recent: PastMeeting[];
  readableDir?: string;
  rejected: string[];
  goal?: AutopilotGoal;
  brief?: string;
  /** 메인과 토론자가 웹 브라우저를 쓸 수 있다 */
  browser?: boolean;
}

export function planPrompt({ focus, recent, readableDir, rejected, goal = 'improve', brief, browser = false }: PlanInput): string {
  const categories = CATEGORIES[goal];
  const revenue = goal === 'revenue';
  const history = recent.length
    ? recent
        .map((m) => `- ${m.topic}${m.adopted ? ` → 채택 ${m.adopted}` : ''}${m.conclusion ? `: ${m.conclusion.slice(0, 300)}` : ''}${m.issues.badJson + m.issues.failed + m.issues.unverified ? ` [진행 문제: 형식 오류 ${m.issues.badJson}, 발언 실패 ${m.issues.failed}, 확인 못 한 근거 ${m.issues.unverified}]` : ''}`)
        .join('\n')
    : '- (아직 없음)';
  const purpose = revenue
    ? '이 회사의 목적은 실제로 돈을 버는 것입니다. 대표가 자는 동안 회사가 스스로 수익으로 이어질 다음 안건을 찾아 회의합니다.'
    : '대표가 자는 동안 회사가 스스로 다음 개선 안건을 찾아 회의합니다.';
  const memo = brief?.trim() ? `\n# 대표 메모 (예산·선호·피할 것)\n${brief.trim()}\n` : '';
  // 대표가 회의 중에 한 지시: 그 회의에만 들어가므로, 다음 안건을 고를 때도 알려 줘야 지켜진다
  const said = recent.flatMap((m) => (m.instructions ?? []).map((t) => `- (${m.topic.slice(0, 40)}${m.topic.length > 40 ? '…' : ''} 회의 중) ${t}`));
  const orders = said.length
    ? `\n# 대표가 최근 회의 중에 한 지시 (최근 것 먼저)\n${said.join('\n')}\n이 지시를 반드시 따르세요. 하지 말라거나 방향을 바꾸라는 지시는 다음 안건에도 계속 지키고, 계속 지켜야 할 것은 constraints에도 넣으세요. 그 회의에만 해당하는 지시는 넘어가도 됩니다.\n`
    : '';
  const assets = revenue
    ? `\n# 회사가 가진 것\n- AI 직원들: 글·코드·기획 문서·디자인 명세를 만들 수 있음. ${browser ? '웹 브라우저로 웹 페이지를 보고 조사할 수 있음. ' : '인터넷 검색, '}결제, 계정 만들기, 외부 게시는 못 함.\n- 대표: 결재와, 계정·결제·외부 게시 같은 실제 실행을 맡음. 시간은 적다고 가정.\n`
    : '';
  const web = browser
    ? `\n# 웹 브라우저\n당신과 회의 토론자는 browser 도구로 웹 페이지를 볼 수 있습니다. 안건을 고르기 전에 필요하면 웹에서 근거(수요·가격·경쟁)를 확인하고, 참고한 주소를 why에 적으세요. 로그인·결제·글쓰기는 하지 않습니다.\n`
    : '';
  return `당신은 AI 회사의 CEO/의장입니다. ${purpose}

# 회사가 맡은 일
${focus}
${memo}${orders}${assets}${web}
# 최근 회의 (최근 것 먼저)
${history}
${readableDir ? `\n# 살펴볼 수 있는 프로젝트\n${readableDir} 안의 파일(PLAN.md, design/, 코드, 테스트)을 읽어 근거를 찾으세요. 읽기 전용이며 비밀 파일은 읽지 마세요.\n` : ''}${rejected.length ? `\n# 이미 다룬 것과 겹쳐서 다시 고를 것\n${rejected.map((r) => `- ${r}`).join('\n')}\n` : ''}
# 할 일
${revenue ? '수익으로 이어질 가장 가치 있는 안건' : '지금 가장 가치 있는 개선 안건'} 하나를 고르세요.
- 분류: ${categories.join(' / ')}. "일하는 방식"은 최근 회의의 진행 문제(형식 오류, 발언 실패, 확인 못 한 근거)를 줄이는 직무 설명서·회의 규칙 개선입니다. 직원들이 서로의 부족한 점을 고치는 안건입니다.
${revenue ? REVENUE_RULES : IMPROVE_RULES}
- 회의 한 번에 결론 낼 수 있게 범위를 좁히세요.
- 정말로 할 가치가 있는 일이 없으면 멈추세요.

# 출력
JSON 객체 하나만 출력하세요.
{"topic":"안건 (질문 형태)","constraints":["지킬 제약"],"why":"지금 이 안건을 고른 이유와 근거","category":"${categories[0]}"}
또는 멈출 때: {"stop":true,"reason":"이유"}`;
}

export async function runAutopilot(o: AutopilotOptions): Promise<AutopilotResult> {
  const now = o.now ?? (() => new Date());
  // 대표가 도중에 바꿀 수 있어 복사해 둔다
  const limits: AutopilotLimits = { ...o.limits };
  let paused = false;
  let finishRequested = false;
  const wake: (() => void)[] = [];
  /** 일시정지 중이면 새 사이클·새 회의를 시작하지 않고 기다린다 */
  const gate = async () => {
    while (paused && !o.signal?.aborted) {
      await new Promise<void>((r) => {
        wake.push(r);
        o.signal?.addEventListener('abort', () => r(), { once: true });
      });
    }
  };
  let calls = 0;
  let cycles = 0;
  let failuresInRow = 0;
  const meetings: string[] = [];
  const stop = async (reason: StopReason): Promise<AutopilotResult> => {
    await o.emit({ type: 'autopilot.stopped', reason, cycles, calls });
    return { cycles, calls, reason, meetings };
  };

  if (o.control) {
    o.control.handler = async (a) => {
      switch (a.type) {
        case 'pause':
          if (paused) return;
          paused = true;
          await o.emit({ type: 'autopilot.paused', cycle: cycles + 1 });
          return;
        case 'resume':
          if (!paused) return;
          paused = false;
          for (const w of wake.splice(0)) w();
          await o.emit({ type: 'autopilot.resumed' });
          return;
        case 'finish':
          if (finishRequested) return;
          finishRequested = true;
          await o.emit({ type: 'autopilot.finish_requested', cycle: cycles + 1 });
          return;
        case 'adjust':
          Object.assign(limits, cleanLimits(a.limits));
          await o.emit({ type: 'autopilot.adjusted', limits: { ...limits, until: limits.until.toISOString() } });
          return;
      }
    };
  }

  const goal = o.goal ?? 'improve';
  try {
    await o.emit({ type: 'autopilot.started', focus: o.focus, goal, ...(o.browser ? { browser: o.browser } : {}), limits: { ...limits, until: limits.until.toISOString() } });

    while (true) {
      await gate();
      if (o.signal?.aborted) return stop('aborted');
      if (finishRequested) return stop('finished');
      if (cycles >= limits.maxCycles) return stop('cycles');
      if (now() >= limits.until) return stop('deadline');
      // 계획 1~2회 + 회의 최소 비용이 남아 있어야 새 사이클을 연다
      const meetingMin = Math.min(limits.perMeetingCalls, 6);
      if (limits.maxCalls - calls < meetingMin + 2) return stop('budget');
      if (failuresInRow >= 3) return stop('failures');

      const cycle = cycles + 1;
      await o.emit({ type: 'autopilot.planning', cycle });

      // 1) 메인 AI가 다음 안건을 찾는다 (겹치면 한 번 다시)
      let plan: PlannedAgenda | null = null;
      const rejected: string[] = [];
      try {
        const recent = await o.recent();
        for (let attempt = 0; attempt < 2 && !plan; attempt++) {
          calls++;
          const res = await o.planner.ask({
            system: '당신은 AI 회사의 CEO/의장이다. 지어내지 않는다. 요청한 JSON 형식만 출력한다.',
            prompt: planPrompt({ focus: o.focus, recent, readableDir: o.readableDir, rejected, goal, brief: o.brief, browser: Boolean(o.browser) }),
            signal: o.signal,
          });
          const j = parseJsonObject(res.text) as { stop?: boolean; reason?: string; topic?: string; constraints?: unknown; why?: string; category?: string };
          if (j.stop) {
            await o.emit({ type: 'autopilot.nothing', cycle, reason: String(j.reason ?? '') });
            return stop('nothing-to-do');
          }
          const topic = String(j.topic ?? '').trim();
          if (!topic) throw new Error('안건이 비어 있음');
          if (recent.some((m) => norm(m.topic) === norm(topic))) {
            rejected.push(topic);
            await o.emit({ type: 'autopilot.duplicate', cycle, topic });
            continue;
          }
          const own = Array.isArray(j.constraints) ? j.constraints.map(String).filter(Boolean) : [];
          plan = {
            topic,
            constraints: goal === 'revenue' ? [...own, ...REVENUE_CONSTRAINTS.filter((c) => !own.includes(c))] : own,
            readableDir: o.readableDir,
            why: String(j.why ?? ''),
            category: String(j.category ?? ''),
            origin: 'autopilot',
          };
        }
        if (!plan) throw new Error('겹치지 않는 안건을 찾지 못함');
      } catch (e) {
        if (o.signal?.aborted) return stop('aborted');
        failuresInRow++;
        cycles++;
        await o.emit({ type: 'autopilot.error', cycle, step: 'plan', error: String(e) });
        continue;
      }
      await o.emit({ type: 'autopilot.plan', cycle, topic: plan.topic, why: plan.why, category: plan.category, constraints: plan.constraints });
      // 안건을 찾는 사이에 멈추라고 했으면 회의를 열지 않는다
      await gate();
      if (o.signal?.aborted) return stop('aborted');
      if (finishRequested) {
        cycles++;
        return stop('finished');
      }

      // 2) 회의 (예산 안에서)
      const budget = Math.min(limits.perMeetingCalls, limits.maxCalls - calls);
      try {
        const r = await o.runMeeting(plan, budget);
        calls += r.calls;
        cycles++;
        meetings.push(r.id);
        failuresInRow = r.failed ? failuresInRow + 1 : 0;
        await o.emit({ type: 'autopilot.meeting', cycle, meetingId: r.id, adopted: r.adopted ?? null, calls: r.calls, failed: Boolean(r.failed), totalCalls: calls });
      } catch (e) {
        if (o.signal?.aborted) return stop('aborted');
        cycles++;
        failuresInRow++;
        await o.emit({ type: 'autopilot.error', cycle, step: 'meeting', error: String(e) });
      }
    }
  } finally {
    if (o.control) o.control.handler = undefined;
    for (const w of wake.splice(0)) w();
  }
}
