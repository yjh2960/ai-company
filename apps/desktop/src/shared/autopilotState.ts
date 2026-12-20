// 자율 모드 이벤트 → 화면에 보일 진행 상황 (마지막으로 켠 실행만)
import type { AutopilotEvent, AutopilotSettings } from './types.ts';

export interface AutopilotLimitsView {
  maxCycles: number;
  maxCalls: number;
  perMeetingCalls: number;
  until: string;
}

export interface AutopilotProgress {
  running: boolean;
  paused: boolean;
  /** "이번 회의 뒤 멈추기"를 눌렀다 */
  finishing: boolean;
  startedAt?: string;
  goal?: string;
  cycles: number;
  calls: number;
  limits?: AutopilotLimitsView;
  stopReason?: string;
}

/** 마지막 시작 이후의 이벤트만 (이전 실행 기록과 섞이지 않게) */
export function currentRun(events: AutopilotEvent[]): AutopilotEvent[] {
  const i = events.findLastIndex((e) => e.type === 'autopilot.started');
  return i < 0 ? [] : events.slice(i);
}

export function autopilotProgress(events: AutopilotEvent[]): AutopilotProgress {
  const run = currentRun(events);
  const p: AutopilotProgress = { running: false, paused: false, finishing: false, cycles: 0, calls: 0 };
  for (const e of run) {
    switch (e.type) {
      case 'autopilot.started':
        Object.assign(p, { running: true, startedAt: e.ts, goal: e.goal as string | undefined, limits: e.limits as AutopilotLimitsView });
        break;
      case 'autopilot.adjusted':
        p.limits = e.limits as AutopilotLimitsView;
        break;
      case 'autopilot.paused':
        p.paused = true;
        break;
      case 'autopilot.resumed':
        p.paused = false;
        break;
      case 'autopilot.finish_requested':
        p.finishing = true;
        break;
      case 'autopilot.meeting':
        p.cycles++;
        if (typeof e.totalCalls === 'number') p.calls = e.totalCalls;
        break;
      case 'autopilot.stopped':
        Object.assign(p, { running: false, paused: false, finishing: false, stopReason: String(e.reason ?? '') });
        if (typeof e.calls === 'number') p.calls = e.calls;
        break;
    }
  }
  return p;
}

/** 진행 중인 한도를 설정 칸 값으로 (시간은 켠 때부터 센 시간) */
export function limitsToSettings(p: AutopilotProgress): Partial<AutopilotSettings> {
  if (!p.limits || !p.startedAt) return {};
  const hours = Math.round(((new Date(p.limits.until).getTime() - new Date(p.startedAt).getTime()) / 3600_000) * 2) / 2;
  return { maxCycles: p.limits.maxCycles, maxCalls: p.limits.maxCalls, perMeetingCalls: p.limits.perMeetingCalls, hours };
}

/** "3시간 20분 남음" / "곧 끝남" */
export function remaining(until: string | undefined, now = Date.now()): string {
  if (!until) return '';
  const m = Math.floor((new Date(until).getTime() - now) / 60_000);
  if (m <= 0) return '시간 다 됨 (지금 회의 뒤 멈춤)';
  const h = Math.floor(m / 60);
  return h ? `${h}시간 ${m % 60}분 남음` : `${m}분 남음`;
}

const GOAL_LABEL: Record<string, string> = { improve: '프로젝트 개선', revenue: '수익 찾기' };
const STOP_LABEL: Record<string, string> = {
  aborted: '대표가 멈춤',
  deadline: '정한 시간 끝',
  budget: '호출 예산 소진',
  cycles: '정한 회의 수 마침',
  failures: '연속 실패',
  'nothing-to-do': '할 가치가 있는 일이 없다고 판단',
  finished: '대표 요청대로 회의 뒤 멈춤',
  error: '오류',
};

/** 자율 모드 실행 한 번의 기록 → 보고서함 문서 (제목·한 줄 요약·본문) */
export function autopilotReport(events: AutopilotEvent[], live = false): { title: string; summary: string; markdown: string; at: string; planCalls: number } {
  const p = autopilotProgress(events);
  const started = events.find((e) => e.type === 'autopilot.started');
  const stopped = events.findLast((e) => e.type === 'autopilot.stopped');
  const meetings = events.filter((e) => e.type === 'autopilot.meeting');
  const meetingCalls = meetings.reduce((n, e) => n + (Number(e.calls) || 0), 0);
  const goal = GOAL_LABEL[String(started?.goal ?? '')] ?? '자율 모드';
  // 끝 기록이 없는데 지금 돌고 있지도 않으면, 실행 중에 앱이 닫힌 것이다
  const stop = stopped ? (STOP_LABEL[String(stopped.reason)] ?? String(stopped.reason)) : live ? '진행 중' : '끊김 (실행 중에 앱이 닫힘)';
  const lines: string[] = [`# 자율 모드 기록 — ${goal}`, '', `- 맡은 일: ${String(started?.focus ?? '-')}`, `- 회의 ${p.cycles}건 · 호출 ${p.calls}회 · 결과: ${stop}`, ''];
  lines.push('## 진행');
  for (const e of events) {
    const time = new Date(e.ts).toTimeString().slice(0, 5);
    if (e.type === 'autopilot.plan') lines.push(`- ${time} 안건(${String(e.category || '-')}): ${String(e.topic)}${e.why ? ` — 이유: ${String(e.why)}` : ''}`);
    else if (e.type === 'autopilot.meeting') lines.push(`- ${time} 회의 끝 — 채택 ${String(e.adopted ?? '-')} · 호출 ${String(e.calls)} · \`${String(e.meetingId)}\``);
    else if (e.type === 'autopilot.error') lines.push(`- ${time} 실패(${String(e.step)}): ${String(e.error)}`);
    else if (e.type === 'autopilot.paused') lines.push(`- ${time} 대표가 일시정지`);
    else if (e.type === 'autopilot.resumed') lines.push(`- ${time} 대표가 재개`);
    else if (e.type === 'autopilot.adjusted') lines.push(`- ${time} 대표가 한도 변경`);
    else if (e.type === 'autopilot.stopped') lines.push(`- ${time} 멈춤 — ${stop}`);
  }
  return {
    title: `자율 모드 기록 — ${goal}`,
    summary: `회의 ${p.cycles}건 · 호출 ${p.calls}회 · ${stop}`,
    markdown: lines.join('\n'),
    at: stopped?.ts ?? started?.ts ?? '',
    // 안건 찾기(메인 AI) 호출은 회의 밖이라 회의 사용량에 안 잡힌다
    planCalls: Math.max(0, p.calls - meetingCalls),
  };
}

/** 한도 바꾸기 미리 보기: 바뀌는 칸마다 "지금 → 바꿀 값"과 그 뜻. 이미 쓴 만큼 이하로 낮추면 warn(지금 회의 뒤 멈춤). */
export function limitChanges(p: AutopilotProgress, next: Pick<AutopilotSettings, 'hours' | 'maxCycles' | 'maxCalls' | 'perMeetingCalls'>, now = Date.now()): { text: string; warn?: boolean }[] {
  if (!p.limits || !p.startedAt) return [];
  const cur = limitsToSettings(p);
  const hm = (d: Date) => d.toTimeString().slice(0, 5);
  const stops = ' (이미 넘음: 지금 회의 뒤 멈춤)';
  const out: { text: string; warn?: boolean }[] = [];
  if (cur.hours !== next.hours) {
    const end = new Date(new Date(p.startedAt).getTime() + next.hours * 3600_000);
    const over = end.getTime() <= now;
    out.push({ text: `시간 ${cur.hours} → ${next.hours}시간 · 끝나는 시각 ${hm(new Date(p.limits.until))} → ${hm(end)}${over ? stops : ''}`, warn: over });
  }
  if (cur.maxCycles !== next.maxCycles) {
    const over = next.maxCycles <= p.cycles;
    out.push({ text: `최대 회의 ${cur.maxCycles} → ${next.maxCycles}회 · 지금 ${p.cycles}회 마침${over ? stops : ` · ${next.maxCycles - p.cycles}회 더`}`, warn: over });
  }
  if (cur.maxCalls !== next.maxCalls) {
    const over = next.maxCalls <= p.calls;
    out.push({ text: `전체 호출 ${cur.maxCalls} → ${next.maxCalls}회 · 지금 ${p.calls}회 씀${over ? stops : ` · ${next.maxCalls - p.calls}회 남음`}`, warn: over });
  }
  if (cur.perMeetingCalls !== next.perMeetingCalls) out.push({ text: `회의당 호출 ${cur.perMeetingCalls} → ${next.perMeetingCalls}회 · 다음 회의부터` });
  return out;
}
