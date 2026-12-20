import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { codexArgs } from '../src/adapters/codex.ts';
import { geminiArgs } from '../src/adapters/gemini.ts';
import { copyEvidence, EvidenceMirror, isSecretName, replacePath } from '../src/evidence.ts';

function fakeProject(): string {
  const p = mkdtempSync(join(tmpdir(), 'evidence-src-'));
  const put = (rel: string, body = 'x') => {
    mkdirSync(join(p, rel, '..'), { recursive: true });
    writeFileSync(join(p, rel), body);
  };
  put('PLAN.md', '# 계획');
  put('src/a.ts', 'export {}');
  put('.env', 'DUMMY_TOKEN=test-only');
  put('apps/web/.env.local', 'DUMMY=1');
  put('keys/server.pem');
  put('keys/server.key');
  put('keys/id_rsa');
  put('keys/id_ed25519');
  put('.git/config');
  put('node_modules/x/index.js');
  return p;
}

test('근거 사본: 비밀 파일·.git·node_modules는 빼고 나머지는 그대로 복사한다', () => {
  const src = fakeProject();
  const dir = copyEvidence(src);
  assert.ok(existsSync(join(dir, 'PLAN.md')));
  assert.ok(existsSync(join(dir, 'src', 'a.ts')));
  for (const gone of ['.env', 'apps/web/.env.local', 'keys/server.pem', 'keys/server.key', 'keys/id_rsa', 'keys/id_ed25519', '.git', 'node_modules']) {
    assert.ok(!existsSync(join(dir, gone)), `${gone}는 사본에 없어야 한다`);
  }
  assert.ok(existsSync(join(dir, 'apps', 'web')), '비밀 파일이 있던 폴더 자체는 남는다');
});

test('근거 사본: 바로 가기(심볼릭 링크)는 따라가지 않는다', (t) => {
  const outside = mkdtempSync(join(tmpdir(), 'evidence-outside-'));
  writeFileSync(join(outside, 'secret.txt'), 'outside');
  const src = fakeProject();
  try {
    symlinkSync(outside, join(src, 'link'), 'junction');
  } catch {
    return t.skip('이 PC에서는 바로 가기를 만들 수 없음');
  }
  const dir = copyEvidence(src);
  assert.ok(!existsSync(join(dir, 'link')), '사본 밖을 가리키는 바로 가기는 복사하지 않는다');
});

test('비밀 파일 이름: Claude의 읽기 금지와 같은 종류', () => {
  for (const n of ['.env', '.env.production', 'a.pem', 'b.key', 'c.p12', 'd.pfx', 'id_rsa', 'id_rsa.pub', 'id_ed25519']) assert.ok(isSecretName(n), n);
  for (const n of ['env.ts', 'keyboard.ts', 'README.md', 'monkey.json']) assert.ok(!isSecretName(n), n);
});

test('경로 바꾸기: \\ 와 / 둘 다, 더 긴 이름의 앞부분은 건드리지 않는다', () => {
  assert.equal(replacePath('근거: C:\\ai\\PLAN.md:11', 'C:\\ai', 'D:\\m'), '근거: D:\\m\\PLAN.md:11');
  assert.equal(replacePath('C:/ai/src/a.ts', 'C:\\ai', 'D:\\m'), 'D:\\m/src/a.ts');
  assert.equal(replacePath('C:\\aiother\\x', 'C:\\ai', 'D:\\m'), 'C:\\aiother\\x');
  if (process.platform === 'win32') assert.equal(replacePath('c:\\AI\\x', 'C:\\ai', 'D:\\m'), 'D:\\m\\x', 'Windows는 대소문자를 가리지 않는다');
});

test('근거 사본 갱신: 1분 안에는 같은 사본, 지난 뒤 쓰는 중이 아니면 새 사본 (옛 사본은 지움)', () => {
  const src = fakeProject();
  let now = 0;
  const m = new EvidenceMirror(src, 60_000, () => now);
  const a = m.acquire();
  m.release();
  now = 30_000;
  assert.equal(m.acquire(), a);
  m.release();
  now = 61_000;
  const b = m.acquire();
  assert.notEqual(b, a);
  assert.ok(!existsSync(a), '옛 사본은 지운다');
  now = 200_000;
  assert.equal(m.acquire(), b, '쓰는 중인 호출이 있으면 바꾸지 않는다');
  assert.equal(m.toMirror(`${src}\\PLAN.md`), `${b}\\PLAN.md`);
  assert.equal(m.fromMirror(`${b}\\PLAN.md:3`), `${src}\\PLAN.md:3`);
});

test('Codex·Gemini 실행 위치: 원본 프로젝트가 아니라 받은 폴더(근거 사본 또는 빈 폴더)', () => {
  const args = codexArgs('gpt-x', 'D:\\evidence', 'D:\\tmp\\last.txt');
  assert.deepEqual(args.slice(args.indexOf('-C'), args.indexOf('-C') + 2), ['-C', 'D:\\evidence']);
  assert.deepEqual(args.slice(args.indexOf('-s'), args.indexOf('-s') + 2), ['-s', 'read-only']);
  const g = geminiArgs('gemini.js', 'default', 'D:\\evidence', true);
  assert.deepEqual(g.slice(g.indexOf('--include-directories'), g.indexOf('--include-directories') + 2), ['--include-directories', 'D:\\evidence']);
  assert.ok(!geminiArgs('gemini.js', 'default', undefined, false).includes('--include-directories'));
});
