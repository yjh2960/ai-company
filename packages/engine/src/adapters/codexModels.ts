// Codex가 이 계정에서 보여 주는 모델 목록: 구독이 바뀌면 쓸 수 있는 모델도 바뀐다 (대표 결정 2026-12-21).
// `codex debug models`는 AI 호출이 아니어서 사용량이 들지 않는다. 점검용 명령이라 형식이 바뀌면 못 읽고, 그때는 앱의 고정 목록을 쓴다.
import { isModelName } from '../org.ts';
import { runProcess } from '../process.ts';

interface CodexModel {
  slug?: unknown;
  visibility?: unknown;
  priority?: unknown;
  /** 곧 사용이 끝나는 모델에는 옮겨 갈 모델이 적혀 있다 */
  upgrade?: unknown;
}

/** 사용자에게 보여 주는(list) 모델만, Codex가 정한 순서대로. 숨김·사용이 끝나는 모델은 뺀다. 못 읽으면 undefined */
export function parseCodexModels(stdout: string): string[] | undefined {
  try {
    const models = (JSON.parse(stdout) as { models?: CodexModel[] }).models;
    if (!Array.isArray(models)) return undefined;
    const list = models
      .filter((m): m is CodexModel & { slug: string } => typeof m.slug === 'string' && isModelName(m.slug) && m.visibility === 'list' && !m.upgrade)
      .sort((a, b) => (Number(a.priority) || 999) - (Number(b.priority) || 999))
      .map((m) => m.slug);
    return list.length ? [...new Set(list)] : undefined;
  } catch {
    return undefined;
  }
}

export async function listCodexModels(run: typeof runProcess = runProcess, command = 'codex'): Promise<string[] | undefined> {
  try {
    const r = await run(command, ['debug', 'models'], { timeoutMs: 30_000 });
    return r.code === 0 ? parseCodexModels(r.stdout) : undefined;
  } catch {
    return undefined;
  }
}
