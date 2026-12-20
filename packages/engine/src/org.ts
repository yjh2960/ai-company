// 회사 조직: 메인 AI(CEO/의장)가 맡길 일에 맞춰 직원을 배치한다.
import { isLocalKind } from './adapters/local.ts';
import { parseJsonObject } from './json.ts';
import type { AgentAdapter } from './types.ts';

export type Role = 'chair' | 'pm' | 'developer' | 'reviewer';
export const ROLES: Role[] = ['chair', 'pm', 'developer', 'reviewer'];
export const ROLE_NAMES: Record<Role, string> = { chair: 'CEO/의장', pm: 'PM', developer: '개발', reviewer: '리뷰/QA' };

/** 구독형 AI 도구별로 고를 수 있는 모델 (로컬 AI는 서버에 설치된 모델을 그때그때 읽는다) */
export const MODEL_CATALOG: Record<string, string[]> = {
  claude: ['opus', 'sonnet', 'haiku'],
  // Codex는 연결 확인 때 Codex에게 직접 묻는다 (adapters/codexModels.ts). 이것은 못 물었을 때 쓰는 목록 (2026-12-21 기준, 이 계정에서 9개 모두 확인)
  codex: ['gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6-astra', 'gpt-6-sol', 'gpt-6-luna', 'gpt-5.6-luna'],
  gemini: ['default'],
};

export const MAX_STAFF = 6;

export interface Staff {
  /** 화면에 보일 이름 (예: Codex-2) */
  name: string;
  role: Role;
  /** claude | codex | gemini */
  kind: string;
  model: string;
  /** 회의에 토론자로 참석하는지 (의장은 항상 회의 주재) */
  inMeetings: boolean;
  /** 메인 AI가 이 직원을 둔 이유 */
  reason: string;
}

export interface Company {
  version: 1;
  /** 대표가 맡기려는 일 */
  work: string;
  /** AI가 근거로 읽는 프로젝트 폴더 */
  project: string;
  staff: Staff[];
  createdAt: string;
  /** 메인 AI가 남긴 조직 설명 */
  summary?: string;
  /** 새 회의의 기본값 (인사·설정 > 회의 규칙) */
  rules?: MeetingRules;
  /** 인사 기록: 채용·해임·직책/모델 변경 (최근 것이 뒤) */
  history?: PersonnelEntry[];
}

export interface MeetingRules {
  maxRounds: number;
  minRounds: number;
  /** 회의 한 번의 AI 호출 상한 */
  maxCalls: number;
}

export interface PersonnelEntry {
  at: string;
  /** owner = 대표, main-ai = 메인 AI(첫 실행 가이드의 배치) */
  by: 'owner' | 'main-ai';
  text: string;
}


export const specOf = (s: Pick<Staff, 'kind' | 'model'>) => `${s.kind}:${s.model}`;

/** 쓸 수 있는 AI → 모델 목록 */
export type Available = Record<string, string[]>;

/** 모델 이름 형식 (로컬 모델 이름 검사용) */
export const isModelName = (m: string) => /^[\w.:\/-]{1,80}$/.test(m);

/** 저장된 설정을 검사할 때: 구독형은 목록 안에서, 로컬은 이름 형식만 본다 (서버가 꺼져 있을 수 있음) */
/** 저장된 회사 설정의 모델 검사. 로컬 AI와 Codex는 목록이 바뀌므로(설치한 모델·구독) 이름 모양만 본다 — 쓸 수 없는 모델이면 실행할 때 CLI가 알려 준다 */
export const knownModel = (kind: string, model: string) => (isLocalKind(kind) || kind === 'codex' ? isModelName(model) : (MODEL_CATALOG[kind] ?? []).includes(model));

/** 메인 AI에게 보낼 배치 요청 */
export function orgPrompt(work: string, chair: Pick<Staff, 'kind' | 'model'>, available: Available): string {
  const catalog = Object.entries(available)
    .map(([k, models]) => `- ${k}${isLocalKind(k) ? ' (로컬 AI: 무료, 파일 읽기 불가, 성능은 모델에 따라 다름)' : ''}: ${models.join(', ')}`)
    .join('\n');
  return `당신은 AI 회사의 CEO/의장입니다. 대표가 맡길 일에 맞춰 직원을 배치하세요.

# 대표가 맡길 일
${work}

# 쓸 수 있는 AI와 모델 (이 안에서만 고를 것)
${catalog}

# 직책
- chair: CEO/의장 — 당신 자신(${specOf(chair)}). 반드시 1명, 바꿀 수 없음. 회의를 주재하고 판정한다.
- pm: 결재된 결론을 업무로 쪼개 배정하고 보고한다. 0~1명.
- developer: 업무를 구현한다.
- reviewer: 다른 AI가 만든 결과물을 검수한다.

# 규칙
- 의장 포함 최대 ${MAX_STAFF}명. 일이 작으면 적게 둔다.
- 교차 검토: 구현자(developer)와 리뷰어(reviewer)에 서로 다른 AI 종류를 넣는다 (가능할 때).
- 회의 토론자(inMeetings: true)는 2~4명. 서로 다른 AI 종류를 섞으면 의견이 다양해진다. 의장은 inMeetings: false.
- 일에 맞는 이유를 reason에 한 줄로 쓴다. 쓸 수 없는 AI·모델을 지어내지 않는다.

# 출력
JSON 객체 하나만 출력하세요.
{"summary":"조직 설명 한두 문장","staff":[{"name":"의장","role":"chair","kind":"${chair.kind}","model":"${chair.model}","inMeetings":false,"reason":"..."},{"name":"Codex","role":"developer","kind":"codex","model":"gpt-6-luna","inMeetings":true,"reason":"..."}]}`;
}

/**
 * 제안을 검사하고 고칠 수 있는 것은 고친다. 고친 내용은 fixes에 남긴다.
 * - 의장은 대표가 고른 메인 AI로 고정
 * - 연결되지 않은 AI·없는 모델은 뺀다
 * - 정원 초과분은 뒤에서부터 뺀다
 * - 회의 토론자가 2명 미만이면 의장 외 직원으로 채운다
 */
export function normalizeOrg(
  raw: unknown,
  chair: Pick<Staff, 'kind' | 'model'>,
  available: Available,
): { staff: Staff[]; summary: string; fixes: string[] } {
  const fixes: string[] = [];
  const obj = (raw && typeof raw === 'object' ? raw : {}) as { staff?: unknown[]; summary?: unknown };
  const list = Array.isArray(obj.staff) ? obj.staff : [];
  const usable = (kind: string, model: string) => (available[kind] ?? []).includes(model);

  const others: Staff[] = [];
  for (const item of list) {
    const s = (item ?? {}) as Partial<Staff>;
    const role = ROLES.includes(s.role as Role) ? (s.role as Role) : undefined;
    if (!role || role === 'chair') continue;
    const kind = String(s.kind ?? '');
    const model = String(s.model ?? '');
    if (!usable(kind, model)) {
      fixes.push(`쓸 수 없는 AI를 뺌: ${kind}:${model}`);
      continue;
    }
    others.push({ name: String(s.name || kind), role, kind, model, inMeetings: Boolean(s.inMeetings), reason: String(s.reason ?? '') });
  }
  if (others.length > MAX_STAFF - 1) {
    fixes.push(`정원 ${MAX_STAFF}명을 넘어 ${others.length - (MAX_STAFF - 1)}명을 뺌`);
    others.length = MAX_STAFF - 1;
  }

  // 같은 이름이 겹치면 번호를 붙인다 (Codex, Codex-2 …)
  const seen = new Map<string, number>();
  for (const s of others) {
    const n = (seen.get(s.name) ?? 0) + 1;
    seen.set(s.name, n);
    if (n > 1) s.name = `${s.name}-${n}`;
  }

  if (others.filter((s) => s.inMeetings).length < 2) {
    for (const s of others) if (!s.inMeetings && others.filter((x) => x.inMeetings).length < 2) s.inMeetings = true;
    fixes.push('회의 토론자가 2명이 되도록 직원을 회의에 넣음');
  }

  const chairStaff: Staff = {
    name: '의장',
    role: 'chair',
    kind: chair.kind,
    model: chair.model,
    inMeetings: false,
    reason: '대표가 고른 메인 AI',
  };
  return { staff: [chairStaff, ...others], summary: typeof obj.summary === 'string' ? obj.summary : '', fixes };
}

/** 메인 AI에게 직원 배치를 맡긴다. 형식이 틀리면 한 번 다시 요청한다. */
export async function proposeOrg(
  mainAi: AgentAdapter,
  work: string,
  chair: Pick<Staff, 'kind' | 'model'>,
  available: Available,
  signal?: AbortSignal,
): Promise<{ staff: Staff[]; summary: string; fixes: string[]; raw: string }> {
  const system = '당신은 AI 회사의 CEO/의장이다. 지어내지 않는다. 요청한 JSON 형식만 출력한다.';
  const prompt = orgPrompt(work, chair, available);
  let raw = (await mainAi.ask({ system, prompt, signal })).text;
  let parsed: unknown;
  try {
    parsed = parseJsonObject(raw);
  } catch {
    raw = (await mainAi.ask({ system, prompt: `${prompt}\n\n(앞선 응답이 올바른 JSON이 아니었습니다. JSON 객체 하나만 다시 출력하세요.)`, signal })).text;
    parsed = parseJsonObject(raw);
  }
  const result = normalizeOrg(parsed, chair, available);
  if (result.staff.filter((s) => s.inMeetings).length < 2)
    throw new Error('회의에 참석할 직원이 2명 미만입니다. 연결된 AI를 늘리거나 다시 시도하세요');
  return { ...result, raw };
}
