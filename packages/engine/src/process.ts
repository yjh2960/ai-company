import { spawn } from 'node:child_process';

export class AbortError extends Error {
  constructor() {
    super('중단됨');
    this.name = 'AbortError';
  }
}

export interface RunOptions {
  cwd?: string;
  stdin?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** 지금 환경 변수에 더할 값 */
  env?: Record<string, string>;
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** 프로세스와 그 자식 프로세스까지 모두 종료한다. */
export function killTree(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  } else {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // 이미 종료됨
    }
  }
}

/** 명령을 실행하고 stdin으로 UTF-8 텍스트를 넘긴 뒤 출력 전체를 돌려준다. */
export function runProcess(cmd: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(new AbortError());

    const child = spawn(cmd, args, { cwd: opts.cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], ...(opts.env ? { env: { ...process.env, ...opts.env } } : {}) });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let settled = false;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = () => {
      killTree(child.pid);
      finish(() => reject(new AbortError()));
    };
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          killTree(child.pid);
          finish(() => reject(new Error(`${cmd} 응답 시간 초과 (${Math.round(opts.timeoutMs! / 1000)}초)`)));
        }, opts.timeoutMs)
      : undefined;

    opts.signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', (d: Buffer) => out.push(d));
    child.stderr.on('data', (d: Buffer) => err.push(d));
    child.on('error', (e) => finish(() => reject(e)));
    child.on('close', (code) =>
      finish(() =>
        resolve({ code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') }),
      ),
    );
    child.stdin.on('error', () => {
      // 프로세스가 입력을 다 읽기 전에 끝난 경우 — 종료 코드로 판단한다
    });
    child.stdin.end(opts.stdin ?? '', 'utf8');
  });
}
