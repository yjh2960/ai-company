import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BROWSER_RULES, BROWSER_SERVER, browserServer, type BrowserOptions } from '../browser.ts';
import { runProcess } from '../process.ts';
import { EvidenceMirror } from '../evidence.ts';
import { removeTempDir } from '../tempdir.ts';
import type { AgentAdapter, AskRequest, AskResult } from '../types.ts';
import type { CliAdapterOptions } from './claude.ts';
import { CODEX_NO_MXC, codexSandbox, sandboxArgs, type CodexSandbox } from './codexSandbox.ts';

interface CodexEvent {
  type?: string;
  message?: string;
  error?: { message?: string };
  usage?: { input_tokens?: number; output_tokens?: number };
}

/**
 * Codex CLI (`codex exec`)를 구독 계정 그대로 호출한다. 승인 요청은 묻지 않고 거절한다.
 * codex에는 시스템 프롬프트 옵션이 없어 직무 설명서를 입력 앞에 붙인다.
 * 읽기 전용: 파일 읽기를 허용하면 비밀 파일을 뺀 근거 사본에서, 아니면 빈 임시 폴더에서 실행한다 (원본 프로젝트 폴더에서는 실행하지 않는다).
 * MXC 격리(codexSandbox.ts)가 되면 그 폴더 밖은 읽지도 못한다.
 * 코드 담당(write): MXC일 때만, 작업 폴더에서 직접 고친다 (작업 폴더 밖 읽기·쓰기, 비밀 파일, git 커밋, 인터넷은 막힌다).
 */
export function codexArgs(model: string, workDir: string, lastMessageFile: string, browser?: BrowserOptions, sandbox: CodexSandbox = 'legacy', write = false): string[] {
  // 브라우저: 안전 서버의 도구만 묻지 않고 승인한다 (위험한 도구는 서버가 이미 뺐다).
  // Codex의 코드 모드는 도구 호출을 샌드박스 속 JS로 돌리는데, 그 샌드박스가 죽으면(이 PC: Secondary Logon 꺼짐) 브라우저까지 못 쓰므로 끈다
  const toml = (a: string[]) => `[${a.map((s) => JSON.stringify(s)).join(',')}]`;
  const server = browser ? browserServer(browser) : undefined;
  const mcp = server
    ? [
        '-c', `mcp_servers.${BROWSER_SERVER}.command=${JSON.stringify(server.command)}`,
        '-c', `mcp_servers.${BROWSER_SERVER}.args=${toml(server.args)}`,
        '-c', `mcp_servers.${BROWSER_SERVER}.default_tools_approval_mode="approve"`,
        '-c', 'features.code_mode=false',
      ]
    : [];
  return ['exec', '--json', '-m', model, ...sandboxArgs(sandbox, write), '-c', 'approval_policy="never"', ...mcp, '--skip-git-repo-check', '--ephemeral', '-o', lastMessageFile, '-C', workDir, '-'];
}

export class CodexAdapter implements AgentAdapter {
  readonly kind = 'codex';
  private mirror?: EvidenceMirror;

  constructor(
    readonly model: string,
    private readonly opts: CliAdapterOptions = {},
  ) {}

  async ask({ system, prompt, signal }: AskRequest): Promise<AskResult> {
    const sandbox = await codexSandbox();
    const write = Boolean(this.opts.write);
    if (write && (sandbox !== 'mxc' || !this.opts.cwd)) throw new Error(CODEX_NO_MXC);
    const dir = await mkdtemp(join(tmpdir(), 'ai-company-codex-'));
    const lastMessageFile = join(dir, 'last.txt');
    const mirror = !write && this.opts.readFiles && this.opts.cwd ? (this.mirror ??= new EvidenceMirror(this.opts.cwd)) : undefined;
    const workDir = write ? this.opts.cwd! : (mirror?.acquire() ?? dir);
    try {
      const args = codexArgs(this.model, workDir, lastMessageFile, this.opts.browser, sandbox, write);
      const input = `${this.opts.browser ? `${system}\n\n${BROWSER_RULES}` : system}\n\n---\n\n${prompt}`;
      const r = await runProcess(this.opts.command ?? 'codex', args, {
        stdin: mirror ? mirror.toMirror(input) : input,
        timeoutMs: this.opts.timeoutMs ?? 600_000,
        signal,
      });

      const events: CodexEvent[] = r.stdout.split(/\r?\n/).flatMap((line) => {
        try {
          return [JSON.parse(line) as CodexEvent];
        } catch {
          return [];
        }
      });
      const completed = events.findLast((e) => e.type === 'turn.completed');
      if (!completed) {
        const failed = events.findLast((e) => e.type === 'turn.failed' || e.type === 'error');
        const reason = failed?.error?.message ?? failed?.message ?? r.stderr.slice(-500);
        throw new Error(`codex 실패 (종료 코드 ${r.code}): ${reason}`);
      }

      const text = await readFile(lastMessageFile, 'utf8').catch(() => '');
      return {
        text: mirror ? mirror.fromMirror(text) : text,
        usage: { inputTokens: completed.usage?.input_tokens, outputTokens: completed.usage?.output_tokens },
      };
    } finally {
      mirror?.release();
      await removeTempDir(dir);
    }
  }
}
