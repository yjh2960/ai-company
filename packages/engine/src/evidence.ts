// 근거 사본: Codex·Gemini CLI에는 경로별 읽기 금지 기능이 없다 (Claude는 --disallowedTools로 막는다).
// 그래서 두 AI에게는 프로젝트 원본 대신, 비밀 파일과 무거운 폴더를 뺀 사본을 근거 폴더로 준다.
// 지시 글 속 원본 경로는 사본 경로로, 답 속 사본 경로는 원본 경로로 바꿔 기록에는 원래 경로가 남는다.
import { cpSync, lstatSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

/** 사본에서 빼는 비밀 파일: Claude의 SECRET_READ_DENY와 같은 종류 (+ 인증서 묶음·다른 SSH 키) */
export function isSecretName(name: string): boolean {
  return /^\.env/i.test(name) || /\.(pem|key|p12|pfx)$/i.test(name) || /^id_(rsa|dsa|ecdsa|ed25519)/i.test(name);
}

/** 근거로 쓸 일이 없고 크기만 큰 폴더 (.git은 비밀이 섞일 수 있어 뺀다) */
const SKIP_DIRS = new Set(['.git', 'node_modules', 'out', 'dist', 'build', '.next', 'coverage', '.vite']);
const MAX_FILE_BYTES = 5_000_000;

/** 프로젝트를 임시 폴더로 복사한다. 비밀 파일·무거운 폴더·큰 파일·바로 가기(심볼릭 링크)는 뺀다. */
export function copyEvidence(src: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'ai-company-evidence-'));
  created.add(dir);
  cpSync(src, dir, {
    recursive: true,
    filter: (from) => {
      if (from === src) return true;
      let st;
      try {
        st = lstatSync(from);
      } catch {
        return false;
      }
      // 바로 가기는 사본 밖(비밀 파일)을 가리킬 수 있어 따라가지 않는다
      if (st.isSymbolicLink()) return false;
      if (st.isDirectory()) return !SKIP_DIRS.has(basename(from));
      return st.isFile() && !isSecretName(basename(from)) && st.size <= MAX_FILE_BYTES;
    },
  });
  return dir;
}

function removeQuiet(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    // 남은 임시 폴더는 OS 임시 폴더 정리에 맡긴다
  }
  created.delete(dir);
}

// 앱·CLI가 끝날 때 남은 사본을 지운다
const created = new Set<string>();
process.once('exit', () => {
  for (const d of created) removeQuiet(d);
});

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 글 속의 경로 from을 to로 바꾼다 (\ 와 / 둘 다, Windows는 대소문자 무시, 더 긴 이름의 앞부분은 건드리지 않음) */
export function replacePath(text: string, from: string, to: string): string {
  const base = from.replace(/[\\/]+$/, '');
  if (!base) return text;
  const variants = [...new Set([base, base.replace(/\\/g, '/'), base.replace(/\//g, '\\')])].map(escape);
  const re = new RegExp(`(?:${variants.join('|')})(?![A-Za-z0-9_.-])`, process.platform === 'win32' ? 'gi' : 'g');
  return text.replace(re, to);
}

/**
 * AI 연결 하나가 쓰는 근거 사본. 처음 쓸 때 만들고, 1분이 지났고 쓰는 중인 호출이 없으면 새로 떠서
 * 회의 중에 바뀐 파일도 반영한다.
 */
export class EvidenceMirror {
  private dir?: string;
  private at = 0;
  private inUse = 0;

  constructor(
    readonly src: string,
    private readonly maxAgeMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  acquire(): string {
    if (!this.dir || (this.inUse === 0 && this.now() - this.at > this.maxAgeMs)) {
      const old = this.dir;
      this.dir = copyEvidence(this.src);
      this.at = this.now();
      if (old) removeQuiet(old);
    }
    this.inUse++;
    return this.dir;
  }

  release(): void {
    this.inUse = Math.max(0, this.inUse - 1);
  }

  /** 지시 글: 원본 경로 → 사본 경로 */
  toMirror(text: string): string {
    return this.dir ? replacePath(text, this.src, this.dir) : text;
  }

  /** 답: 사본 경로 → 원본 경로 */
  fromMirror(text: string): string {
    return this.dir ? replacePath(text, this.dir, this.src) : text;
  }
}
