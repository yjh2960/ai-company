// 인사·설정 화면이 쓰는 기본값 (렌더러가 엔진 실행 코드를 가져오지 않도록 여기 둔다)
import type { MeetingRules, Role } from '../../../../packages/engine/src/org.ts';

/** 엔진 org.ts의 MAX_STAFF와 같아야 한다 (테스트로 확인) */
export const MAX_STAFF = 6;

export const DEFAULT_RULES: MeetingRules = { maxRounds: 3, minRounds: 1, maxCalls: 20 };

export const ROLE_LABEL: Record<Role, string> = { chair: 'CEO/의장', pm: 'PM', developer: '개발', reviewer: '리뷰/QA' };

/** 직책별 기본 AI·모델: 새로 채용하는 직원이 이걸로 시작하고, "기본값과 다름" 판단에 쓴다 */
export const ROLE_DEFAULTS: Record<Role, { kind: string; model: string }> = {
  chair: { kind: 'claude', model: 'opus' },
  pm: { kind: 'claude', model: 'sonnet' },
  developer: { kind: 'codex', model: 'gpt-6-luna' },
  reviewer: { kind: 'gemini', model: 'default' },
};

/** 직원의 AI 도구 이름 */
export const AGENT_LABEL: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', strata: 'Strata (로컬)', ollama: 'Ollama (로컬)', lmstudio: 'LM Studio (로컬)' };

type Staff = import('./types.ts').Staff;

/** 짧은 이름: Claude Code → Claude, Strata (로컬) → Strata */
const shortName = (kind: string) => (AGENT_LABEL[kind] ?? kind).replace(/ \(로컬\)| CLI| Code/g, '');

/**
 * 메인 AI 제안이 실패했을 때 쓰는 기본 조직: 연결된 AI로 토론자를 2명 이상 채운다.
 * 서로 다른 AI를 먼저 쓰고(교차 검토), 모자라면 같은 AI의 다른 모델을 쓴다. 첫 토론자는 개발, 둘째는 리뷰/QA.
 */
export function defaultStaff(chair: { kind: string; model: string }, agents: { kind: string; models: string[] }[]): Staff[] {
  const staff: Staff[] = [{ name: '의장', role: 'chair', kind: chair.kind, model: chair.model, inMeetings: false, reason: '대표가 고른 메인 AI' }];
  const taken = new Set(['의장']);
  const add = (kind: string, model: string, role: 'developer' | 'reviewer') => {
    const base = shortName(kind);
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base}-${n}`;
    taken.add(name);
    staff.push({ name, role, kind, model, inMeetings: true, reason: '기본 조직 (메인 AI 제안 실패)' });
  };
  const order = ['codex', 'gemini', 'claude'];
  const usable = agents.filter((a) => a.models.length).sort((a, b) => (order.indexOf(a.kind) + 1 || 9) - (order.indexOf(b.kind) + 1 || 9));
  // 각 AI에서 의장과 겹치지 않는 모델을 하나씩
  const pick = (a: { kind: string; models: string[] }, avoid: string[]) => {
    const role = Object.values(ROLE_DEFAULTS).find((d) => d.kind === a.kind && a.models.includes(d.model) && !avoid.includes(d.model))?.model;
    return role ?? a.models.find((m) => !avoid.includes(m)) ?? a.models[0]!;
  };
  for (const a of usable) {
    const debaters = staff.length - 1;
    if (debaters >= 3) break;
    add(a.kind, pick(a, a.kind === chair.kind ? [chair.model] : []), debaters === 1 ? 'reviewer' : 'developer');
  }
  // 그래도 2명이 안 되면 연결된 AI의 다른 모델로 채운다
  for (const a of usable) {
    while (staff.length - 1 < 2) {
      const used = staff.filter((s) => s.kind === a.kind).map((s) => s.model);
      add(a.kind, a.models.find((m) => !used.includes(m)) ?? a.models[0]!, staff.length - 1 === 1 ? 'reviewer' : 'developer');
    }
  }
  return staff;
}

/** 회의 한 번에 드는 호출 어림: 라운드마다 (토론자 + 상태판 1) + 판정 1. 형식 오류 재요청은 빼고 센다. */
export function estimateCalls(debaters: number, rounds: number): number {
  return rounds * (debaters + 1) + 1;
}

/** 업무 보드에서 구현을 맡을 수 있는 AI: 작업 폴더 밖 쓰기·비밀 파일·위험한 명령이 막히는 것을 실제로 확인했다.
 *  Codex는 Windows MXC 격리가 되는 PC에서만 (메인 프로세스가 확인하고, 안 되면 이유를 알려 준다) */
export const IMPLEMENTER_KINDS = ['claude', 'gemini', 'codex'];

/** 맡기기에 드는 호출 수 어림: 지시 1 + (직원 n + 검토 1) × (다시 고치는 횟수 + 1) + 보고 1 */
export function estimateTaskCalls(workers: number, maxRevisions: number): number {
  return 2 + (workers + 1) * (maxRevisions + 1);
}
