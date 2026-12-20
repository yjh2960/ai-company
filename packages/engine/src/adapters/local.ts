import type { AgentAdapter, AskRequest, AskResult } from '../types.ts';

/**
 * 내 PC에서 도는 로컬 AI 서버. 모두 OpenAI 호환 API(/v1/chat/completions, /v1/models)를 연다.
 * Strata는 기본으로 127.0.0.1:8080에서 돈다 (strata launch). 같은 포트를 쓰는 다른 OpenAI 호환 서버(llama.cpp 등)도 여기로 붙는다.
 * 구독이 필요 없고 인터넷 없이도 동작하지만, 파일 읽기 같은 도구는 없다.
 */
export const LOCAL_SERVERS: Record<string, { label: string; baseUrl: string }> = {
  strata: { label: 'Strata', baseUrl: 'http://127.0.0.1:8080/v1' },
  ollama: { label: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1' },
  lmstudio: { label: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1' },
};

export const isLocalKind = (kind: string) => kind in LOCAL_SERVERS;

type Fetch = typeof fetch;

export interface LocalAdapterOptions {
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: Fetch;
}

/** 추론형 로컬 모델(Qwen 등)이 답 앞에 붙이는 생각 과정. 안의 괄호가 JSON 해석을 깨므로 뺀다. */
export const stripThinking = (text: string) => text.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^[\s\S]*?<\/think>/, '').trim();

const NO_TOOLS = '\n\n(참고: 당신에게는 파일을 읽는 도구가 없습니다. 파일 내용을 아는 척하지 말고, 파일 근거가 필요하면 "확인 안 함"이라고 쓰세요.)';

/** 로컬 서버에 설치된 모델 목록. 서버가 꺼져 있으면 예외. */
export async function listLocalModels(kind: string, opts: LocalAdapterOptions = {}): Promise<string[]> {
  const base = opts.baseUrl ?? LOCAL_SERVERS[kind]?.baseUrl;
  if (!base) throw new Error(`알 수 없는 로컬 AI: ${kind}`);
  const res = await (opts.fetchImpl ?? fetch)(`${base}/models`, { signal: AbortSignal.timeout(opts.timeoutMs ?? 2_000) });
  if (!res.ok) throw new Error(`${LOCAL_SERVERS[kind]?.label ?? kind} 응답 ${res.status}`);
  const body = (await res.json()) as { data?: { id?: string }[] };
  return (body.data ?? []).map((m) => String(m.id ?? '')).filter(Boolean);
}

export class LocalAdapter implements AgentAdapter {
  constructor(
    readonly kind: string,
    readonly model: string,
    private readonly opts: LocalAdapterOptions = {},
  ) {
    if (!isLocalKind(kind) && !opts.baseUrl) throw new Error(`알 수 없는 로컬 AI: ${kind}`);
  }

  async ask({ system, prompt, signal }: AskRequest): Promise<AskResult> {
    const base = this.opts.baseUrl ?? LOCAL_SERVERS[this.kind]!.baseUrl;
    const timeout = AbortSignal.timeout(this.opts.timeoutMs ?? 600_000);
    const res = await (this.opts.fetchImpl ?? fetch)(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        stream: false,
        messages: [
          { role: 'system', content: system + NO_TOOLS },
          { role: 'user', content: prompt },
        ],
      }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!res.ok) throw new Error(`${LOCAL_SERVERS[this.kind]?.label ?? this.kind} 오류 ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const body = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    return {
      text: stripThinking(String(body.choices?.[0]?.message?.content ?? '')),
      usage: { inputTokens: body.usage?.prompt_tokens, outputTokens: body.usage?.completion_tokens },
    };
  }
}
