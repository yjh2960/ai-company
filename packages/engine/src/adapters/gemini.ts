import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BROWSER_RULES, BROWSER_SERVER, browserServer } from '../browser.ts';
import { runProcess } from '../process.ts';
import { EvidenceMirror } from '../evidence.ts';
import { removeTempDir } from '../tempdir.ts';
import type { AgentAdapter, AskRequest, AskResult } from '../types.ts';
import type { CliAdapterOptions } from './claude.ts';

/**
 * Gemini CLI의 실행 파일(gemini.js). Windows에서는 `gemini`가 .ps1/.cmd 스크립트라
 * Node에서 바로 실행할 수 없으므로 실제 엔트리를 node로 실행한다.
 */
export function resolveGeminiEntry(env: NodeJS.ProcessEnv = process.env): string {
  const candidates = [
    env.GEMINI_CLI_JS,
    env.APPDATA && join(env.APPDATA, 'npm', 'node_modules', '@google', 'gemini-cli', 'bundle', 'gemini.js'),
  ].filter((p): p is string => Boolean(p));
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error('Gemini CLI를 찾지 못함 — `npm i -g @google/gemini-cli` 후 다시 시도하거나 GEMINI_CLI_JS로 gemini.js 경로를 지정하세요');
  return found;
}

/**
 * gemini 인자. 확장 기능을 끄고(-e none), 승인이 필요한 도구(쓰기·셸)는 묻지 않으니 거절되게 둔다.
 * 프로젝트 폴더의 설정(hook 등)이 실행되지 않도록 빈 임시 폴더에서 실행하고, 읽기 허용 시 프로젝트는 --include-directories로만 붙인다.
 */
export function geminiArgs(entry: string, model: string, projectDir?: string, readFiles = false, write = false, browser = false): string[] {
  // 구현 단계(write): 편집 도구만 자동 승인(auto_edit). 셸 등 나머지는 승인할 사람이 없어 거절된다.
  const args = [entry, '-p', '위 지시에 따라 답하세요.', '--output-format', 'json', '-e', 'none', '--skip-trust', '--approval-mode', write ? 'auto_edit' : 'default'];
  if (model && model !== 'default') args.push('-m', model);
  if ((readFiles || write) && projectDir) args.push('--include-directories', projectDir);
  // 브라우저: 사용자가 따로 등록한 MCP 서버는 빼고 AI 회사 안전 서버만 쓴다
  if (browser) args.push('--allowed-mcp-server-names', BROWSER_SERVER);
  return args;
}

/**
 * gemini.js를 실행할 Node. 엔진이 Electron 앱 안에서 돌면 process.execPath는 Electron 실행 파일이라
 * gemini.js가 엉뚱하게 실행되므로, 그때는 설치된 node를 쓴다.
 */
export function nodeCommand(versions: NodeJS.ProcessVersions = process.versions, execPath = process.execPath): string {
  return versions.electron ? 'node' : execPath;
}

interface GeminiOutput {
  response?: string;
  error?: { message?: string } | string;
  stats?: { models?: Record<string, { tokens?: { prompt?: number; candidates?: number; total?: number } }> };
}

/**
 * Gemini CLI (`gemini -p`)를 로그인된 계정 그대로 호출한다.
 * 경로별 읽기 금지가 없어서, 파일 읽기를 허용하면 원본 대신 비밀 파일을 뺀 근거 사본을 붙인다.
 */
export class GeminiAdapter implements AgentAdapter {
  readonly kind = 'gemini';
  private mirror?: EvidenceMirror;

  constructor(
    readonly model: string,
    private readonly opts: CliAdapterOptions & { entry?: string } = {},
  ) {}

  async ask({ system, prompt, signal }: AskRequest): Promise<AskResult> {
    const entry = this.opts.entry ?? resolveGeminiEntry();
    const neutralCwd = await mkdtemp(join(tmpdir(), 'ai-company-gemini-'));
    // 구현 단계는 작업 폴더(git worktree: 추적되지 않는 비밀 파일이 없음)를 그대로 붙이고, 회의는 근거 사본을 붙인다
    const write = Boolean(this.opts.write && this.opts.cwd);
    const mirror = !write && this.opts.readFiles && this.opts.cwd ? (this.mirror ??= new EvidenceMirror(this.opts.cwd)) : undefined;
    const evidenceDir = write ? this.opts.cwd : mirror?.acquire();
    const b = this.opts.browser;
    try {
      // 브라우저: 빈 임시 폴더의 작업 공간 설정으로 안전 서버 하나만 붙인다. 이 폴더만 신뢰하게 해야 설정을 읽는다
      if (b) {
        await mkdir(join(neutralCwd, '.gemini'));
        await writeFile(join(neutralCwd, '.gemini', 'settings.json'), JSON.stringify({ mcpServers: { [BROWSER_SERVER]: { ...browserServer(b), trust: true } } }), 'utf8');
      }
      const input = `${b ? `${system}\n\n${BROWSER_RULES}` : system}\n\n---\n\n${prompt}`;
      const r = await runProcess(this.opts.command ?? nodeCommand(), geminiArgs(entry, this.model, evidenceDir, Boolean(evidenceDir), write, Boolean(b)), {
        cwd: neutralCwd,
        stdin: mirror ? mirror.toMirror(input) : input,
        timeoutMs: this.opts.timeoutMs ?? 600_000,
        signal,
        ...(b ? { env: { GEMINI_CLI_TRUST_WORKSPACE: 'true' } } : {}),
      });

      let out: GeminiOutput;
      try {
        out = JSON.parse(r.stdout);
      } catch {
        throw new Error(`gemini 출력을 읽지 못함 (종료 코드 ${r.code}): ${(r.stderr || r.stdout).slice(-500)}`);
      }
      if (out.error) {
        const msg = typeof out.error === 'string' ? out.error : out.error.message;
        throw new Error(`gemini 오류: ${String(msg).slice(0, 500)}`);
      }

      const models = Object.values(out.stats?.models ?? {});
      const sum = (pick: (t: { prompt?: number; candidates?: number }) => number | undefined) =>
        models.reduce((n, m) => n + (pick(m.tokens ?? {}) ?? 0), 0);
      const text = String(out.response ?? '');
      return {
        text: mirror ? mirror.fromMirror(text) : text,
        usage: { inputTokens: sum((t) => t.prompt), outputTokens: sum((t) => t.candidates) },
      };
    } finally {
      mirror?.release();
      await removeTempDir(neutralCwd);
    }
  }
}
