import { join, resolve } from 'node:path';

export interface AppPaths {
  /** 회의 기록·보고서가 쌓이는 곳 */
  dataRoot: string;
  runsDir: string;
  reportsDir: string;
  /** 직무 설명서 (회의 프롬프트) */
  rolesDir: string;
  /** 회사 설정이 없을 때 쓰는 프로젝트 폴더 */
  defaultProject: string;
  /** AI 직원 웹 브라우저의 안전 서버 (Playwright MCP를 감싼 browser-mcp.mjs) */
  browserServer: string;
  /** 대표가 AI 브라우저에 로그인해 두는 창 (browser-login.mjs) */
  browserLogin: string;
}

/**
 * 개발 중에는 저장소 안에서 실행된다 (apps/desktop → 저장소 루트의 runs/·reports/·org/roles).
 * 설치본은 설치 폴더에 쓸 수 없으므로 기록은 문서 폴더의 "AI 회사"에 두고, 직무 설명서는 설치 파일에 같이 넣은 것을 읽는다.
 */
export function appPaths(o: { packaged: boolean; appPath: string; resourcesPath: string; documents: string }): AppPaths {
  if (!o.packaged) {
    const repo = resolve(o.appPath, '..', '..');
    const engine = join(repo, 'packages', 'engine');
    return { dataRoot: repo, runsDir: join(repo, 'runs'), reportsDir: join(repo, 'reports'), rolesDir: join(repo, 'org', 'roles'), defaultProject: repo, browserServer: join(engine, 'browser-mcp.mjs'), browserLogin: join(engine, 'browser-login.mjs') };
  }
  const data = join(o.documents, 'AI 회사');
  // 설치본: 안전 서버와 Playwright MCP 패키지를 resources/browser에 함께 넣는다 (외부 node가 asar 안은 못 읽는다)
  const browser = join(o.resourcesPath, 'browser');
  return { dataRoot: data, runsDir: join(data, 'runs'), reportsDir: join(data, 'reports'), rolesDir: join(o.resourcesPath, 'roles'), defaultProject: o.documents, browserServer: join(browser, 'browser-mcp.mjs'), browserLogin: join(browser, 'browser-login.mjs') };
}
