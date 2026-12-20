// Codex 명령 실행의 격리 방식 (대표 결정 2026-12-20):
// Windows MXC(프로세스 격리)를 쓸 수 있으면 권한 프로필로 "자기 폴더만" 읽게 한다. 예전 샌드박스(-s read-only)는 PC의 모든 파일을 읽을 수 있고,
// 읽기 범위를 좁히는 프로필은 예전 샌드박스에서 실행되지 않는다(:root 읽기 필요). MXC가 없으면 예전 방식으로 돌고 코드 담당은 맡기지 않는다.
import { readFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { runProcess } from '../process.ts';

export type CodexSandbox = 'mxc' | 'legacy';

export const CODEX_NO_MXC = '이 PC에서는 Codex가 코드를 고칠 수 없습니다: Windows MXC 격리를 쓸 수 없어 작업 폴더 밖을 막지 못합니다';

/** 비밀 파일: 작업 폴더 안에 있어도 코드 담당이 읽지 못하게 (Claude의 SECRET_READ_DENY와 같은 이름들) */
const SECRET_GLOBS = ['**/.env*', '**/*.pem', '**/*.key', '**/id_rsa*'];

export const READER_PROFILE = 'ai_company_reader';
export const CODER_PROFILE = 'ai_company_coder';

/** 읽기 전용(토론자·직원·메인 검토): 받은 폴더(근거 사본 또는 빈 폴더)와 Codex가 정한 최소 시스템 경로만 읽는다 */
const READER = `permissions.${READER_PROFILE}={extends=":read-only", filesystem={":root"="deny", ":minimal"="read", ":workspace_roots"={"."="read"}}}`;
/** 코드 담당: 작업 폴더 안에서만 읽고 고친다. 임시 폴더 쓰기·비밀 파일 읽기는 막는다 (.git은 :workspace가 읽기 전용으로 둔다) */
const CODER = `permissions.${CODER_PROFILE}={extends=":workspace", filesystem={":root"="deny", ":minimal"="read", ":tmpdir"="deny", ":slash_tmp"="deny", glob_scan_max_depth=6, ":workspace_roots"={${SECRET_GLOBS.map((g) => `"${g}"="deny"`).join(', ')}}}}`;

/** codex exec 격리 인자: MXC면 권한 프로필, 아니면 예전 읽기 전용 샌드박스 */
export function sandboxArgs(mode: CodexSandbox, write = false): string[] {
  if (mode === 'legacy') return ['-s', 'read-only'];
  const [profile, name] = write ? [CODER, CODER_PROFILE] : [READER, READER_PROFILE];
  return ['-c', 'windows.sandbox="mxc"', '-c', profile, '-c', `default_permissions="${name}"`];
}

/** 사용자 Codex 설정에 예전 샌드박스 설정이 있으면 Codex가 권한 프로필을 무시한다 (그러면 예전 방식으로) */
export function usesLegacySettings(config: string): boolean {
  return /^\s*(sandbox_mode\s*=|\[sandbox_workspace_write\])/m.test(config);
}

export interface SandboxProbe {
  command?: string;
  run?: typeof runProcess;
  platform?: string;
  /** 사용자 config.toml 내용 (테스트용; 없으면 CODEX_HOME 또는 ~/.codex에서 읽는다) */
  userConfig?: string;
}

/** 이 PC에서 Codex가 MXC 격리로 명령을 실행할 수 있는지 (Codex 문서의 확인 명령, AI 호출 없음) */
export async function detectCodexSandbox(o: SandboxProbe = {}): Promise<CodexSandbox> {
  if ((o.platform ?? process.platform) !== 'win32') return 'legacy';
  const config = o.userConfig ?? (await readFile(join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml'), 'utf8').catch(() => ''));
  if (usesLegacySettings(config)) return 'legacy';
  try {
    const r = await (o.run ?? runProcess)(o.command ?? 'codex', ['-c', 'windows.sandbox="mxc"', 'sandbox', '--include-managed-config', '-P', ':workspace', '-C', tmpdir(), '--', 'cmd.exe', '/d', '/c', 'echo MXC_OK'], { timeoutMs: 30_000 });
    return r.code === 0 && r.stdout.includes('MXC_OK') ? 'mxc' : 'legacy';
  } catch {
    return 'legacy';
  }
}

let cached: Promise<CodexSandbox> | undefined;
/** 앱이 켜져 있는 동안 한 번만 확인한다 */
export function codexSandbox(): Promise<CodexSandbox> {
  return (cached ??= detectCodexSandbox());
}
