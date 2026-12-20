// AI 브라우저 로그인: 대표가 로그인 창(browser-login.mjs)에서 로그인하면 그 로그인을 파일에 두고, AI 직원의 브라우저가 불러 쓴다.
// 평소 Chrome 프로필과는 따로다. 대표가 언제든 지울 수 있다.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { BrowserLoginStatus } from '../shared/types.ts';

// co.kr·com.au처럼 두 단계 국가 도메인: 사이트 이름을 하나 더 붙여 묶는다
const SECOND_LEVEL = new Set(['co', 'com', 'net', 'or', 'org', 'go', 'ac', 'ne', 're', 'pe', 'gov', 'edu']);

/** 쿠키 도메인을 사이트 이름으로 묶는다: accounts.google.com·.google.com → google.com */
export function siteOf(host: string): string {
  const h = host.replace(/^\./, '').toLowerCase();
  if (!h || /^[\d.]+$/.test(h) || !h.includes('.')) return h;
  const parts = h.split('.');
  const n = parts.length >= 3 && parts.at(-1)!.length === 2 && SECOND_LEVEL.has(parts.at(-2)!) ? 3 : 2;
  return parts.slice(-n).join('.');
}

/** 저장된 로그인에 쿠키·사이트 저장소가 있는 사이트들 (없으면 saved: false) */
export async function loginStatus(file: string): Promise<BrowserLoginStatus> {
  try {
    const [text, s] = await Promise.all([readFile(file, 'utf8'), stat(file)]);
    const state = JSON.parse(text) as { cookies?: { domain?: string }[]; origins?: { origin?: string }[] };
    const hosts = [
      ...(state.cookies ?? []).map((c) => c.domain ?? ''),
      ...(state.origins ?? []).map((o) => {
        try {
          return new URL(o.origin ?? '').hostname;
        } catch {
          return '';
        }
      }),
    ];
    const sites = [...new Set(hosts.map(siteOf).filter(Boolean))].sort();
    return sites.length ? { saved: true, savedAt: s.mtime.toISOString(), sites } : { saved: false, sites: [] };
  } catch {
    return { saved: false, sites: [] };
  }
}

/** 로그인 창은 한 번에 하나. 대표가 창을 닫으면 저장하고 끝난다 */
export class BrowserLogin {
  private child?: ChildProcess;

  constructor(private readonly o: { file: string; script: string }) {}

  get isOpen(): boolean {
    return Boolean(this.child);
  }

  /** 로그인 창을 열고, 대표가 창을 닫아 저장이 끝나면 저장된 상태를 돌려준다 */
  async open(): Promise<BrowserLoginStatus> {
    if (this.child) throw new Error('AI 브라우저 로그인 창이 이미 열려 있습니다');
    await mkdir(dirname(this.o.file), { recursive: true });
    // Electron 안에서는 Electron을 node로 돌린다 (설치된 node가 없어도 열리게)
    const child = spawn(process.execPath, [this.o.script, this.o.file], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
    this.child = child;
    let err = '';
    child.stderr?.on('data', (d) => (err += d));
    try {
      const code = await new Promise<number | null>((resolve, reject) => {
        child.once('error', reject);
        child.once('exit', resolve);
      });
      if (code !== 0) {
        const why = /is not found|not found at/i.test(err) ? '이 PC에서 Chrome을 찾지 못했습니다' : (err.trim().split(/\r?\n/)[0] ?? '').slice(0, 200);
        throw new Error(`AI 브라우저 로그인 창을 열지 못했습니다${why ? `: ${why}` : ''}`);
      }
    } finally {
      this.child = undefined;
    }
    return loginStatus(this.o.file);
  }

  /** 앱을 끌 때: 지금까지 한 로그인을 저장하고 창을 닫게 한다 */
  close(): void {
    this.child?.stdin?.end();
  }

  /** 저장된 로그인을 지운다 (다음 회의·맡기기부터 AI는 로그인 없이 본다) */
  async clear(): Promise<BrowserLoginStatus> {
    if (this.child) throw new Error('로그인 창을 닫은 뒤에 지우세요');
    await rm(this.o.file, { force: true });
    return loginStatus(this.o.file);
  }
}
