import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { BrowserLogin, loginStatus, siteOf } from '../src/main/browserLogin.ts';

test('사이트 이름: 하위 도메인과 앞의 점을 떼고, co.kr 같은 두 단계 국가 도메인은 하나 더 붙인다', () => {
  assert.equal(siteOf('.google.com'), 'google.com');
  assert.equal(siteOf('accounts.google.com'), 'google.com');
  assert.equal(siteOf('nid.naver.com'), 'naver.com');
  assert.equal(siteOf('www.coupang.co.kr'), 'coupang.co.kr');
  assert.equal(siteOf('127.0.0.1'), '127.0.0.1');
  assert.equal(siteOf('localhost'), 'localhost');
});

test('로그인 상태: 쿠키·사이트 저장소의 사이트를 묶어 보여 주고, 없거나 비었거나 깨졌으면 저장 안 됨', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'login-'));
  const file = join(dir, 'ai-browser-login.json');
  assert.deepEqual(await loginStatus(file), { saved: false, sites: [] });
  await writeFile(file, JSON.stringify({ cookies: [{ domain: '.google.com' }, { domain: 'accounts.google.com' }, { domain: 'nid.naver.com' }], origins: [{ origin: 'https://kmong.com' }] }));
  const s = await loginStatus(file);
  assert.equal(s.saved, true);
  assert.deepEqual(s.sites, ['google.com', 'kmong.com', 'naver.com']);
  assert.ok(s.savedAt);
  await writeFile(file, JSON.stringify({ cookies: [], origins: [] }));
  assert.equal((await loginStatus(file)).saved, false, '창만 열고 닫았으면 저장된 로그인이 없는 것');
  await writeFile(file, '{깨짐');
  assert.equal((await loginStatus(file)).saved, false);
});

/** 로그인 창 대신: 표준 입력이 닫히면(앱 종료) 또는 바로 저장하고 끝나는 가짜 스크립트 */
async function fakeScript(dir: string, body: string): Promise<string> {
  const script = join(dir, 'fake-login.mjs');
  await writeFile(script, body);
  return script;
}

test('로그인 창: 창을 닫아 저장이 끝나면 저장된 상태를 돌려주고, 열려 있는 동안 두 번째 창과 지우기는 막는다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'login-'));
  const file = join(dir, 'sub', 'ai-browser-login.json');
  const script = await fakeScript(
    dir,
    `import { writeFileSync } from 'node:fs';
process.stdin.on('end', () => { writeFileSync(process.argv[2], JSON.stringify({ cookies: [{ domain: '.naver.com' }], origins: [] })); process.exit(0); });
process.stdin.resume();`,
  );
  const login = new BrowserLogin({ file, script });
  const opened = login.open();
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(login.isOpen, true);
  await assert.rejects(login.open(), /이미 열려/);
  await assert.rejects(login.clear(), /닫은 뒤/);
  login.close();
  const s = await opened;
  assert.deepEqual(s.sites, ['naver.com']);
  assert.equal(login.isOpen, false);

  const cleared = await login.clear();
  assert.equal(cleared.saved, false);
  assert.ok(!existsSync(file), '지우면 파일이 없어진다');
});

test('로그인 창: Chrome을 못 찾는 등 실패하면 이유를 알려 주고 다시 열 수 있다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'login-'));
  const script = await fakeScript(dir, `console.error("browserType.launch: Chromium distribution 'chrome' is not found at C:\\\\x"); process.exit(1);`);
  const login = new BrowserLogin({ file: join(dir, 'l.json'), script });
  await assert.rejects(login.open(), /Chrome을 찾지 못했습니다/);
  assert.equal(login.isOpen, false);
});
