export interface AskRequest {
  system: string;
  prompt: string;
  signal?: AbortSignal;
}

export interface Usage {
  costUsd?: number;
  inputTokens?: number;
  outputTokens?: number;
}

export interface AskResult {
  text: string;
  usage?: Usage;
  /** 차단된 파일 읽기 시도 (비밀 파일 등) */
  deniedReads?: string[];
}

/** 하나의 AI 에이전트(CLI)와 대화하는 방법. */
export interface AgentAdapter {
  readonly kind: string;
  readonly model: string;
  ask(req: AskRequest): Promise<AskResult>;
}

/** 회의에 참여하는 직원. */
export interface Participant {
  id: string;
  name: string;
  adapter: AgentAdapter;
}
