import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BROWSER_RULES, BROWSER_SERVER, browserServer, type BrowserOptions } from '../browser.ts';
import { runProcess } from '../process.ts';
import { removeTempDir } from '../tempdir.ts';
import type { AgentAdapter, AskRequest, AskResult } from '../types.ts';

export interface CliAdapterOptions {
  /** AI가 일하는 프로젝트 폴더 */
  cwd?: string;
  timeoutMs?: number;
  command?: string;
  /** 프로젝트 파일 읽기 허용 (읽기 전용, 비밀 파일 제외). 토론자는 근거를 찾고 의장은 근거를 대조하는 데 쓴다. */
  readFiles?: boolean;
  /**
   * 구현 단계: 작업 폴더(cwd) 안의 파일을 고칠 수 있다. 명령 실행(Bash)은 주지 않아 push·설치·삭제 명령은 못 한다.
   * 비밀 파일과 .git은 읽기·쓰기 모두 막는다. cwd 밖은 -p 모드에서 승인할 사람이 없어 거절된다.
   */
  write?: boolean;
  /**
   * 맡기기의 메인 검토: 작업 폴더에서 읽기 + 명령 실행(테스트·빌드). 고치기 도구는 주지 않는다.
   * 위험한 명령(push·커밋·되돌리기·설치·삭제·인터넷)은 도구 수준에서 막는다 (대표 결정 2026-12-20).
   */
  shell?: boolean;
  /** 웹 브라우저(AI 회사 안전 서버로 감싼 Playwright MCP). 위험한 브라우저 도구는 서버가 막는다 */
  browser?: BrowserOptions;
}

/** 읽기를 허용해도 막는 비밀 파일 */
export const SECRET_READ_DENY = ['Read(**/.env*)', 'Read(**/*.pem)', 'Read(**/*.key)', 'Read(**/id_rsa*)', 'Read(**/.git/**)'];

/** 메인이 명령을 실행해도 막는 것: git 기록 바꾸기·push, 패키지 설치, 삭제, 인터넷 (접두어 기준이라 완전하지는 않다) */
export const DANGEROUS_BASH_DENY = [
  'git push', 'git commit', 'git reset', 'git checkout', 'git switch', 'git rebase', 'git merge', 'git branch -D', 'git branch -d', 'git worktree', 'git clean', 'git stash',
  'npm install', 'npm i', 'npm ci', 'npm uninstall', 'npm publish', 'npm exec', 'npx -y', 'pnpm add', 'pnpm install', 'pnpm i', 'yarn add', 'yarn install', 'pip install', 'pip3 install',
  'rm', 'rmdir', 'del', 'rd', 'Remove-Item', 'shred', 'format',
  'curl', 'wget', 'Invoke-WebRequest', 'Invoke-RestMethod', 'iwr', 'irm', 'ssh', 'scp',
].map((c) => `Bash(${c}:*)`);

/** 구현 단계에서도 막는 쓰기 (비밀 파일·git 내부) */
export const SECRET_WRITE_DENY = ['.env*', '*.pem', '*.key', 'id_rsa*', '.git', '.git/**'].flatMap((p) => [`Edit(**/${p})`, `Write(**/${p})`]);

/**
 * claude -p 인자. 사용자 설정·플러그인·MCP·스킬을 불러오지 않는다.
 * 파일 읽기를 허용하면 Read·Glob만 주고 비밀 파일 읽기는 막는다. (Grep은 비밀 파일 내용까지 훑을 수 있어 주지 않는다)
 * 브라우저 설정 파일(browserConfig)을 주면 그 MCP 서버 하나만 붙이고 도구를 자동 허용한다.
 */
export function claudeArgs(model: string, systemFile: string, readFiles = false, write = false, shell = false, browserConfig?: string): string[] {
  const browserTool = browserConfig ? [`mcp__${BROWSER_SERVER}`] : [];
  const tools = write
    ? ['--tools', 'Read', 'Glob', 'Edit', 'Write', '--permission-mode', 'acceptEdits', '--disallowedTools', ...SECRET_READ_DENY, ...SECRET_WRITE_DENY]
    : shell
      ? ['--tools', 'Read', 'Glob', 'Bash', '--allowedTools', 'Bash', ...browserTool, '--disallowedTools', ...SECRET_READ_DENY, ...DANGEROUS_BASH_DENY]
      : readFiles
      ? ['--tools', 'Read', 'Glob', '--disallowedTools', ...SECRET_READ_DENY]
      : ['--tools', ''];
  const browser = browserConfig ? ['--mcp-config', browserConfig, ...(shell ? [] : ['--allowedTools', ...browserTool])] : [];
  return [
    '-p',
    '--output-format', 'json',
    '--restricted',
    '--strict-mcp-config',
    '--disable-slash-commands',
    ...tools,
    ...browser,
    '--no-session-persistence',
    '--model', model,
    '--system-prompt-file', systemFile,
  ];
}

/** Claude Code CLI (`claude -p`)를 구독 계정 그대로 호출한다. */
export class ClaudeAdapter implements AgentAdapter {
  readonly kind = 'claude';

  constructor(
    readonly model: string,
    private readonly opts: CliAdapterOptions = {},
  ) {}

  async ask({ system, prompt, signal }: AskRequest): Promise<AskResult> {
    const dir = await mkdtemp(join(tmpdir(), 'ai-company-claude-'));
    const systemFile = join(dir, 'system.md');
    const b = this.opts.browser;
    const browserConfig = b ? join(dir, 'mcp.json') : undefined;
    try {
      await writeFile(systemFile, b ? `${system}\n\n${BROWSER_RULES}` : system, 'utf8');
      if (b && browserConfig) await writeFile(browserConfig, JSON.stringify({ mcpServers: { [BROWSER_SERVER]: browserServer(b) } }), 'utf8');
      const r = await runProcess(this.opts.command ?? 'claude', claudeArgs(this.model, systemFile, this.opts.readFiles, this.opts.write, this.opts.shell, browserConfig), {
        cwd: this.opts.cwd,
        stdin: prompt,
        timeoutMs: this.opts.timeoutMs ?? 600_000,
        signal,
      });

      let out: {
        result?: unknown;
        is_error?: boolean;
        subtype?: string;
        total_cost_usd?: number;
        usage?: { input_tokens?: number; output_tokens?: number };
        permission_denials?: { tool_input?: { file_path?: string } }[];
      };
      try {
        out = JSON.parse(r.stdout);
      } catch {
        throw new Error(`claude 출력을 읽지 못함 (종료 코드 ${r.code}): ${(r.stderr || r.stdout).slice(0, 500)}`);
      }
      if (out.is_error) throw new Error(`claude 오류: ${String(out.result ?? out.subtype).slice(0, 500)}`);

      return {
        text: String(out.result ?? ''),
        usage: { costUsd: out.total_cost_usd, inputTokens: out.usage?.input_tokens, outputTokens: out.usage?.output_tokens },
        deniedReads: out.permission_denials?.map((d) => d.tool_input?.file_path ?? '?'),
      };
    } finally {
      await removeTempDir(dir);
    }
  }
}
