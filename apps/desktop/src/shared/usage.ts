// 회의 기록(agent.call) → AI별 사용량. 구독 한도는 서비스가 알려주지 않으므로 아는 값(호출·시간·출력 토큰)만 센다.
import type { MeetingEvent } from './types.ts';

export interface UsageRow {
  /** 종류:모델 (예: claude:sonnet) */
  key: string;
  kind: string;
  model: string;
  /** 이 AI가 맡은 자리 (의장/토론자) */
  seats: string[];
  calls: number;
  failed: number;
  ms: number;
  outputTokens: number;
  /** Claude가 알려주는 API 요금 환산값 (구독은 따로 청구되지 않음, 참고용) */
  costUsd: number;
  /** 단계별 호출 수: 발언·상태판·판정·재요청·대표 질문 */
  stages: Record<string, number>;
}

export interface UsageSummary {
  rows: UsageRow[];
  meetings: number;
  calls: number;
  failed: number;
  ms: number;
  outputTokens: number;
  costUsd: number;
  stages: Record<string, number>;
}

/** purpose(round2, board1, verdict, owner_question, round1:retry …) → 화면 단계 이름 */
export function stageOf(purpose: string): string {
  if (purpose.endsWith(':retry')) return '재요청';
  if (purpose.startsWith('round')) return '발언';
  if (purpose.startsWith('board')) return '상태판';
  if (purpose === 'verdict') return '판정';
  if (purpose === 'owner_question') return '대표 질문';
  return '기타';
}

type Person = { id: string; name?: string; kind: string; model: string };

/** 회의 하나의 사용량 */
export function meetingUsage(events: MeetingEvent[]): UsageRow[] {
  const started = events.find((e) => e.type === 'meeting.started');
  if (!started) return [];
  const people = new Map<string, Person & { seat: string }>();
  const chair = started.chair as Person | undefined;
  if (chair) people.set(chair.id, { ...chair, seat: '의장' });
  for (const d of (started.debaters as Person[] | undefined) ?? []) people.set(d.id, { ...d, seat: '토론자' });

  const rows = new Map<string, UsageRow>();
  for (const e of events) {
    if (e.type !== 'agent.call') continue;
    const p = people.get(String(e.participantId));
    if (!p) continue;
    const key = `${p.kind}:${p.model}`;
    const row = rows.get(key) ?? { key, kind: p.kind, model: p.model, seats: [], calls: 0, failed: 0, ms: 0, outputTokens: 0, costUsd: 0, stages: {} };
    if (!row.seats.includes(p.seat)) row.seats.push(p.seat);
    const usage = (e.usage ?? {}) as { outputTokens?: number; costUsd?: number };
    row.calls++;
    if (e.ok === false) row.failed++;
    row.ms += Number(e.ms) || 0;
    row.outputTokens += Number(usage.outputTokens) || 0;
    row.costUsd += Number(usage.costUsd) || 0;
    const stage = stageOf(String(e.purpose ?? ''));
    row.stages[stage] = (row.stages[stage] ?? 0) + 1;
    rows.set(key, row);
  }
  return [...rows.values()];
}

/** 여러 회의를 합친다 (호출 많은 순) */
export function summarizeUsage(perMeeting: UsageRow[][]): UsageSummary {
  const rows = new Map<string, UsageRow>();
  for (const list of perMeeting) {
    for (const r of list) {
      const acc = rows.get(r.key) ?? { ...r, seats: [], calls: 0, failed: 0, ms: 0, outputTokens: 0, costUsd: 0, stages: {} };
      for (const s of r.seats) if (!acc.seats.includes(s)) acc.seats.push(s);
      acc.calls += r.calls;
      acc.failed += r.failed;
      acc.ms += r.ms;
      acc.outputTokens += r.outputTokens;
      acc.costUsd += r.costUsd;
      for (const [k, n] of Object.entries(r.stages)) acc.stages[k] = (acc.stages[k] ?? 0) + n;
      rows.set(r.key, acc);
    }
  }
  const all = [...rows.values()].sort((a, b) => b.calls - a.calls || a.key.localeCompare(b.key));
  const stages: Record<string, number> = {};
  for (const r of all) for (const [k, n] of Object.entries(r.stages)) stages[k] = (stages[k] ?? 0) + n;
  const sum = (f: (r: UsageRow) => number) => all.reduce((n, r) => n + f(r), 0);
  return {
    rows: all,
    meetings: perMeeting.filter((l) => l.length).length,
    calls: sum((r) => r.calls),
    failed: sum((r) => r.failed),
    ms: sum((r) => r.ms),
    outputTokens: sum((r) => r.outputTokens),
    costUsd: sum((r) => r.costUsd),
    stages,
  };
}
