import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { appPaths } from '../src/main/paths.ts';

test('앱 경로: 개발 중에는 저장소 안, 설치본은 문서 폴더의 "AI 회사"와 설치 파일 속 직무 설명서', () => {
  const appDir = resolve('/ai/apps/desktop');
  const dev = appPaths({ packaged: false, appPath: appDir, resourcesPath: 'R', documents: 'D' });
  const repo = resolve(appDir, '..', '..');
  assert.deepEqual(dev, { dataRoot: repo, runsDir: join(repo, 'runs'), reportsDir: join(repo, 'reports'), rolesDir: join(repo, 'org', 'roles'), defaultProject: repo, browserServer: join(repo, 'packages', 'engine', 'browser-mcp.mjs'), browserLogin: join(repo, 'packages', 'engine', 'browser-login.mjs') });

  const docs = resolve('/Users/me/Documents');
  const res = resolve('/Program Files/AI Company/resources');
  const p = appPaths({ packaged: true, appPath: join(res, 'app.asar'), resourcesPath: res, documents: docs });
  assert.equal(p.runsDir, join(docs, 'AI 회사', 'runs'), '설치 폴더(쓰기 불가)가 아니라 문서 폴더에 기록한다');
  assert.equal(p.reportsDir, join(docs, 'AI 회사', 'reports'));
  assert.equal(p.rolesDir, join(res, 'roles'));
  assert.equal(p.browserServer, join(res, 'browser', 'browser-mcp.mjs'), '브라우저 안전 서버는 asar 밖(resources)에 둔다');
  assert.equal(p.browserLogin, join(res, 'browser', 'browser-login.mjs'), '로그인 창도 같은 곳 (같은 Playwright를 쓴다)');
  assert.ok(!p.runsDir.startsWith(res));
});
