import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { claudeArgs, SECRET_READ_DENY } from '../src/adapters/claude.ts';
import { geminiArgs, resolveGeminiEntry } from '../src/adapters/gemini.ts';
import type { StatementRecord } from '../src/model.ts';
import { boardPrompt, proposalPrompt, rebuttalPrompt, verdictPrompt } from '../src/prompts.ts';

test('claude: 파일 읽기를 허용하면 Read·Glob만 주고 비밀 파일은 막는다', () => {
  const args = claudeArgs('sonnet', 'sys.md', true);
  const tools = args.slice(args.indexOf('--tools') + 1, args.indexOf('--disallowedTools'));
  assert.deepEqual(tools, ['Read', 'Glob']);
  assert.ok(!args.includes('Grep') && !args.includes('Bash') && !args.includes('Edit'));
  for (const rule of SECRET_READ_DENY) assert.ok(args.includes(rule));
  assert.ok(SECRET_READ_DENY.includes('Read(**/.env*)'));
  for (const flag of ['--restricted', '--strict-mcp-config', '--disable-slash-commands']) assert.ok(args.includes(flag));
});

test('claude: 파일 읽기를 허용하지 않으면 도구가 하나도 없다', () => {
  const args = claudeArgs('opus', 'sys.md');
  assert.equal(args[args.indexOf('--tools') + 1], '');
  assert.ok(!args.includes('--disallowedTools'));
});

test('gemini: 확장 끄기·신뢰 건너뛰기·기본 승인 모드, 프로젝트는 읽기 허용 때만 붙인다', () => {
  const on = geminiArgs('g.js', 'default', 'C:/proj', true);
  assert.equal(on[0], 'g.js');
  for (const a of ['--skip-trust', '--output-format', 'json', '-e', 'none', '--approval-mode', 'default']) assert.ok(on.includes(a), a);
  assert.equal(on[on.indexOf('--include-directories') + 1], 'C:/proj');
  assert.ok(!on.includes('-m'), 'default 모델이면 -m을 넣지 않음');
  assert.ok(!on.includes('--yolo') && !on.includes('-y'));

  const off = geminiArgs('g.js', 'gemini-x', 'C:/proj', false);
  assert.ok(!off.includes('--include-directories'));
  assert.equal(off[off.indexOf('-m') + 1], 'gemini-x');
});

test('gemini: 실행 파일 위치를 환경 변수나 APPDATA에서 찾는다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gem-entry-'));
  const entry = join(dir, 'npm', 'node_modules', '@google', 'gemini-cli', 'bundle', 'gemini.js');
  await mkdir(join(entry, '..'), { recursive: true });
  await writeFile(entry, '');
  assert.equal(resolveGeminiEntry({ APPDATA: dir }), entry);
  assert.equal(resolveGeminiEntry({ GEMINI_CLI_JS: entry }), entry);
  assert.throws(() => resolveGeminiEntry({ APPDATA: join(dir, 'none') }), /Gemini CLI를 찾지 못함/);
});

test('파일 읽기 안내는 토론자 프롬프트에만 들어간다', () => {
  const agenda = { topic: 't', constraints: [], readableDir: 'C:/proj' };
  const last: StatementRecord = { round: 1, participantId: 'd', label: 'A', data: { position: 'p' }, raw: '' };
  assert.match(proposalPrompt(agenda, 'A'), /C:\/proj 안의 파일을 읽어/);
  assert.match(rebuttalPrompt(agenda, 2, 'A', last, {}), /비밀 파일/);
  assert.doesNotMatch(boardPrompt(agenda, 1, 3, [], null), /파일을 읽어/);
  assert.doesNotMatch(verdictPrompt(agenda, {}, []), /파일을 읽어/);
  assert.doesNotMatch(proposalPrompt({ topic: 't', constraints: [] }, 'A'), /파일을 읽어/);
});

test('임시 폴더 정리는 실패해도 예외를 던지지 않는다 (응답을 버리지 않음)', async () => {
  const { removeTempDir } = await import('../src/tempdir.ts');
  await assert.doesNotReject(removeTempDir(join(tmpdir(), 'no-such-dir-' + Date.now())));
  const dir = await mkdtemp(join(tmpdir(), 'cleanup-'));
  await writeFile(join(dir, 'f.txt'), 'x');
  await removeTempDir(dir);
  const { existsSync } = await import('node:fs');
  assert.equal(existsSync(dir), false);
});

test('gemini: Electron 안에서는 Electron 실행 파일 대신 설치된 node로 실행한다', async () => {
  const { nodeCommand } = await import('../src/adapters/gemini.ts');
  assert.equal(nodeCommand({ node: '26.0.0' } as unknown as NodeJS.ProcessVersions, 'C:/node/node.exe'), 'C:/node/node.exe');
  assert.equal(nodeCommand({ node: '24.0.0', electron: '45.8.2' } as unknown as NodeJS.ProcessVersions, 'C:/app/electron.exe'), 'node');
});

test('구현 단계 Claude: 읽기·찾기·고치기·쓰기만, 명령 실행 없음, 비밀 파일·.git은 읽기·쓰기 모두 막음', async () => {
  const { claudeArgs, SECRET_READ_DENY, SECRET_WRITE_DENY } = await import('../src/adapters/claude.ts');
  const args = claudeArgs('sonnet', 'sys.md', true, true);
  const tools = args.slice(args.indexOf('--tools') + 1, args.indexOf('--permission-mode'));
  assert.deepEqual(tools, ['Read', 'Glob', 'Edit', 'Write']);
  assert.ok(!args.includes('Bash'), '명령 실행 도구는 주지 않는다');
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'acceptEdits');
  for (const rule of [...SECRET_READ_DENY, ...SECRET_WRITE_DENY]) assert.ok(args.includes(rule), rule);
  assert.ok(SECRET_WRITE_DENY.includes('Write(**/.env*)') && SECRET_WRITE_DENY.includes('Edit(**/.git/**)'));
  // 회의(읽기 전용)는 그대로
  const read = claudeArgs('sonnet', 'sys.md', true);
  assert.ok(!read.includes('Edit') && !read.includes('--permission-mode'));
});

test('메인 검토(명령 실행): 읽기·찾기·명령만, 고치기 도구 없음, 위험 명령과 비밀 파일은 막음', async () => {
  const { claudeArgs, DANGEROUS_BASH_DENY, SECRET_READ_DENY } = await import('../src/adapters/claude.ts');
  const args = claudeArgs('opus', 'sys.md', true, false, true);
  assert.deepEqual(args.slice(args.indexOf('--tools') + 1, args.indexOf('--allowedTools')), ['Read', 'Glob', 'Bash']);
  assert.ok(!args.includes('Edit') && !args.includes('Write'), '메인은 코드를 고치지 않는다');
  for (const rule of [...SECRET_READ_DENY, ...DANGEROUS_BASH_DENY]) assert.ok(args.includes(rule), rule);
  for (const must of ['Bash(git push:*)', 'Bash(npm install:*)', 'Bash(rm:*)', 'Bash(curl:*)', 'Bash(git commit:*)']) assert.ok(DANGEROUS_BASH_DENY.includes(must), must);
});
