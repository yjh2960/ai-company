// 인사·설정에서 바꾼 내용 → 인사 기록 문장. 저장 전 직원 목록과 편집 중인 행을 비교한다.
import { ROLE_LABEL } from './companyDefaults.ts';
import type { MeetingRules, PersonnelEntry, Staff } from './types.ts';

/** 편집 중인 직원 한 명. orig = 저장된 목록에서의 위치 (새로 채용한 직원은 없음) */
export interface StaffRow {
  staff: Staff;
  orig?: number;
}

const RULE_LABEL: Record<keyof MeetingRules, string> = { maxRounds: '최대 라운드', minRounds: '최소 라운드', maxCalls: '회의 예산' };

export function personnelChanges(before: Staff[], rows: StaffRow[], beforeRules: MeetingRules, afterRules: MeetingRules, at: string): PersonnelEntry[] {
  const out: string[] = [];
  const kept = new Set(rows.map((r) => r.orig).filter((i): i is number => i !== undefined));
  before.forEach((s, i) => {
    if (!kept.has(i)) out.push(`해임 — ${s.name} (${ROLE_LABEL[s.role]})`);
  });
  for (const { staff: s, orig } of rows) {
    if (orig === undefined) {
      out.push(`채용 — ${s.name} (${ROLE_LABEL[s.role]}, ${s.kind}:${s.model})`);
      continue;
    }
    const b = before[orig]!;
    if (b.name !== s.name) out.push(`이름 변경 — ${b.name} → ${s.name}`);
    if (b.role !== s.role) out.push(`직책 변경 — ${s.name}: ${ROLE_LABEL[b.role]} → ${ROLE_LABEL[s.role]}`);
    if (b.model !== s.model) out.push(`모델 변경 — ${s.name}: ${b.model} → ${s.model}`);
    if (b.inMeetings !== s.inMeetings && s.role !== 'chair') out.push(`회의 참석 — ${s.name}: ${b.inMeetings ? '참석' : '불참'} → ${s.inMeetings ? '참석' : '불참'}`);
  }
  for (const k of Object.keys(RULE_LABEL) as (keyof MeetingRules)[]) {
    if (beforeRules[k] !== afterRules[k]) out.push(`회의 규칙 변경 — ${RULE_LABEL[k]} ${beforeRules[k]} → ${afterRules[k]}`);
  }
  return out.map((text) => ({ at, by: 'owner', text }));
}

/** 같은 AI로 직원을 더 뽑을 때 이름: Codex, Codex-2, Codex-3 … */
export function nextName(base: string, taken: string[]): string {
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n++) if (!taken.includes(`${base}-${n}`)) return `${base}-${n}`;
}
