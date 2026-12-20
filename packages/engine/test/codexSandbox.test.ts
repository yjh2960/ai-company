import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codexArgs } from '../src/adapters/codex.ts';
import { CODER_PROFILE, detectCodexSandbox, READER_PROFILE, sandboxArgs, usesLegacySettings } from '../src/adapters/codexSandbox.ts';
import type { RunResult } from '../src/process.ts';

test('Codex 격리 확인: Windows에서 MXC 확인 명령이 MXC_OK를 내면 mxc, 아니면 예전 방식', async () => {
  const calls: string[][] = [];
  const run = (stdout: string, code = 0) => async (cmd: string, args: string[]): Promise<RunResult> => (calls.push([cmd, ...args]), { code, stdout, stderr: '' });
  assert.equal(await detectCodexSandbox({ run: run('MXC_OK\r\n') as never, platform: 'win32', userConfig: '' }), 'mxc');
  assert.ok(calls[0]!.includes('windows.sandbox="mxc"') && calls[0]!.includes('echo MXC_OK'), 'Codex 문서의 확인 명령 (AI 호출 없음)');
  assert.equal(await detectCodexSandbox({ run: run('', 1) as never, platform: 'win32', userConfig: '' }), 'legacy');
  const boom = (async () => { throw new Error('ENOENT'); }) as never;
  assert.equal(await detectCodexSandbox({ run: boom, platform: 'win32', userConfig: '' }), 'legacy', 'Codex가 없으면 예전 방식');
  assert.equal(await detectCodexSandbox({ run: run('MXC_OK') as never, platform: 'darwin', userConfig: '' }), 'legacy', 'Windows에서만');
});

test('Codex 격리 확인: 사용자 설정에 예전 sandbox_mode가 있으면 권한 프로필이 무시되므로 예전 방식', async () => {
  assert.equal(usesLegacySettings('model = "x"\nsandbox_mode = "workspace-write"\n'), true);
  assert.equal(usesLegacySettings('[sandbox_workspace_write]\nnetwork_access = true\n'), true);
  assert.equal(usesLegacySettings('model = "x"\n# sandbox_mode = "danger-full-access"\n'), false, '주석은 무시');
  const ok = (async () => ({ code: 0, stdout: 'MXC_OK', stderr: '' })) as never;
  assert.equal(await detectCodexSandbox({ run: ok, platform: 'win32', userConfig: 'sandbox_mode = "danger-full-access"\n' }), 'legacy');
});

test('Codex 실행 인자: MXC면 읽기 전용은 받은 폴더만 읽는 프로필, 코드 담당은 작업 폴더만 쓰는 프로필 (-s를 쓰면 프로필이 무시된다)', () => {
  const reader = codexArgs('gpt-x', 'D:\\evidence', 'D:\\last.txt', undefined, 'mxc');
  assert.ok(!reader.includes('-s'), '-s를 주면 Codex가 예전 샌드박스로 돌아간다');
  assert.ok(reader.includes(`default_permissions="${READER_PROFILE}"`));
  const readerProfile = reader.find((a) => a.startsWith(`permissions.${READER_PROFILE}=`))!;
  assert.match(readerProfile, /extends=":read-only"/);
  assert.match(readerProfile, /":root"="deny"/);
  const coder = codexArgs('gpt-x', 'D:\\work\\t-001', 'D:\\last.txt', undefined, 'mxc', true);
  assert.deepEqual(coder.slice(coder.indexOf('-C'), coder.indexOf('-C') + 2), ['-C', 'D:\\work\\t-001']);
  const coderProfile = coder.find((a) => a.startsWith(`permissions.${CODER_PROFILE}=`))!;
  for (const rule of ['extends=":workspace"', '":root"="deny"', '":tmpdir"="deny"', '"**/.env*"="deny"', '"**/*.pem"="deny"', '"**/*.key"="deny"', '"**/id_rsa*"="deny"']) assert.ok(coderProfile.includes(rule), rule);
  assert.ok(coder.includes(`default_permissions="${CODER_PROFILE}"`));
  assert.deepEqual(sandboxArgs('legacy'), ['-s', 'read-only'], 'MXC가 없으면 지금처럼');
});
