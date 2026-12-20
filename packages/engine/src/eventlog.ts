import { appendFile } from 'node:fs/promises';

export interface MeetingEvent {
  ts: string;
  type: string;
  [key: string]: unknown;
}

/** 회의의 모든 일을 JSONL 파일에 한 줄씩 남긴다. */
export class EventLog {
  constructor(
    readonly file: string,
    private readonly onEvent?: (e: MeetingEvent) => void,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private queue: Promise<void> = Promise.resolve();

  /** 부른 순서대로 쓴다: 회의 밖에서 대표 개입이 끼어들어도 기록 순서가 섞이지 않는다 */
  emit(type: string, data: Record<string, unknown> = {}): Promise<void> {
    const event: MeetingEvent = { ts: this.now().toISOString(), type, ...data };
    const write = this.queue.then(async () => {
      await appendFile(this.file, `${JSON.stringify(event)}\n`, 'utf8');
      this.onEvent?.(event);
    });
    this.queue = write.catch(() => undefined);
    return write;
  }
}
