import type { AgentAdapter, AskRequest, AskResult } from '../types.ts';

export type Responder = (req: AskRequest, callNumber: number) => string | Promise<string>;

/** 테스트용 가짜 에이전트. 받은 요청을 모두 기록한다. */
export class MockAdapter implements AgentAdapter {
  readonly kind = 'mock';
  readonly calls: AskRequest[] = [];

  constructor(
    readonly model: string,
    private readonly respond: Responder,
  ) {}

  async ask(req: AskRequest): Promise<AskResult> {
    this.calls.push(req);
    return { text: await this.respond(req, this.calls.length) };
  }
}
