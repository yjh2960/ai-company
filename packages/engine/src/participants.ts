import { ClaudeAdapter } from './adapters/claude.ts';
import { CodexAdapter } from './adapters/codex.ts';
import { GeminiAdapter } from './adapters/gemini.ts';
import { isLocalKind, LocalAdapter } from './adapters/local.ts';
import type { BrowserOptions } from './browser.ts';
import type { AgentAdapter, Participant } from './types.ts';

export const AGENT_NAMES: Record<string, string> = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', strata: 'Strata', ollama: 'Ollama', lmstudio: 'LM Studio' };

/** 기본 배치: 직책별 기본 모델 (design/people-settings-brief.md) */
export const DEFAULT_CHAIR = 'claude:opus';
export const DEFAULT_DEBATERS = ['claude:sonnet', 'codex:gpt-6-luna', 'gemini:default'];

export interface ParticipantOptions {
  /** AI가 근거로 읽는 프로젝트 폴더 */
  cwd: string;
  timeoutMs: number;
  readFiles: boolean;
  /** 웹 브라우저 (Claude·Gemini·Codex만 쓴다. 로컬 AI에는 붙지 않는다) */
  browser?: BrowserOptions;
}

/** "종류:모델" (예: claude:sonnet) 으로 AI 연결을 만든다. */
export function makeAdapter(spec: string, opts: ParticipantOptions): AgentAdapter {
  const [kind, model] = spec.split(':');
  if (!kind || !model) throw new Error(`"${spec}" 형식이 잘못됨 — 종류:모델 (예: claude:sonnet)`);
  if (kind === 'claude') return new ClaudeAdapter(model, opts);
  if (kind === 'codex') return new CodexAdapter(model, opts);
  if (kind === 'gemini') return new GeminiAdapter(model, opts);
  // 로컬 AI: 모델 이름에 ':'가 들어갈 수 있다 (예: ollama:qwen3:14b)
  if (isLocalKind(kind)) return new LocalAdapter(kind, spec.slice(kind.length + 1), { timeoutMs: opts.timeoutMs });
  throw new Error(`지원하지 않는 종류: ${kind} (claude, codex, gemini, strata, ollama, lmstudio)`);
}

export function makeParticipant(id: string, spec: string, opts: ParticipantOptions): Participant {
  const adapter = makeAdapter(spec, opts);
  return { id, name: `${AGENT_NAMES[adapter.kind] ?? adapter.kind} (${adapter.model})`, adapter };
}

/** 회의 시각으로 기록 폴더 이름을 만든다 (예: 20261220-013806-meeting) */
export function runFolderName(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-meeting`;
}
