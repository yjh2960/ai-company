/** 토론자 출력 (org/roles/debater.md) */
export interface Statement {
  type?: string;
  position?: string;
  reasoning?: string[];
  fails_when?: string[];
  needs?: string;
  critiques?: { target?: string; weakness?: string; evidence?: string }[];
  agreements?: { target?: string; point?: string; but_fails_when?: string }[];
  changed_because?: string | null;
  answer_to_chair?: string;
}

/** 의장 상태판 (org/roles/chair.md) */
export interface Board {
  type?: string;
  round?: number;
  options?: { id: string; summary?: string }[];
  agreed?: string[];
  open_issues?: { issue?: string; for?: string; against?: string }[];
  rejected?: { id?: string; reason?: string }[];
  next_question?: string;
  consensus?: boolean;
}

/** 의장 판정 */
export interface Verdict {
  type?: string;
  options?: { id: string; summary?: string; scores?: Record<string, number>; reasons?: Record<string, string> }[];
  rejected?: { id?: string; reason?: string }[];
  conclusion?: string;
  adopted?: string;
  strongest_dissent?: string;
  todo_draft?: string[];
  /** 의장이 파일에서 직접 대조한 근거 */
  verified?: string[];
  /** 대조하지 못했거나 내용이 다른 근거 (사유 포함) */
  unverified?: string[];
}

export const CRITERIA = ['정확성', '실현 가능성', '비용', '위험', '근거'] as const;

/** 한 라운드에서 한 참석자가 낸 발언 */
export interface StatementRecord {
  round: number;
  participantId: string;
  label: string;
  data: Statement | null;
  raw: string;
}
