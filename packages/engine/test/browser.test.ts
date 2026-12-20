import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { claudeArgs } from '../src/adapters/claude.ts';
import { codexArgs } from '../src/adapters/codex.ts';
import { geminiArgs } from '../src/adapters/gemini.ts';
import { browserServer, DEFAULT_BROWSER_SERVER } from '../src/browser.ts';

test('브라우저 서버: 매번 빈 프로필로 이 PC의 Chrome, 숨김을 고르면 창 없이', () => {
  const visible = browserServer({ mode: 'visible' });
  assert.equal(visible.args[0], DEFAULT_BROWSER_SERVER);
  assert.ok(visible.args.includes('--isolated'));
  assert.deepEqual(visible.args.slice(visible.args.indexOf('--browser'), visible.args.indexOf('--browser') + 2), ['--browser', 'chrome']);
  assert.ok(!visible.args.includes('--headless'));
  assert.ok(browserServer({ mode: 'headless' }).args.includes('--headless'));
  assert.equal(browserServer({ mode: 'visible', server: 'D:\\app\\browser-mcp.mjs' }).args[0], 'D:\\app\\browser-mcp.mjs');
  assert.ok(!visible.args.includes('--storage-state'), '저장된 로그인이 없으면 로그인 없이');
});

test('브라우저 서버: 대표가 저장한 로그인을 주면 그 로그인을 불러 따로 연다 (Codex에도 같은 인자)', () => {
  const login = 'C:\\Users\\대표\\AppData\\Roaming\\AI 회사\\ai-browser-login.json';
  const b = browserServer({ mode: 'headless', login });
  assert.deepEqual(b.args.slice(b.args.indexOf('--storage-state'), b.args.indexOf('--storage-state') + 2), ['--storage-state', login]);
  assert.ok(b.args.includes('--isolated'), 'AI가 바꾼 로그인은 파일에 다시 쓰지 않는다');
  const c = codexArgs('gpt-x', 'D:\\w', 'D:\\last.txt', { mode: 'headless', login });
  const argsLine = c.find((a) => a.startsWith('mcp_servers.browser.args='))!;
  assert.ok(JSON.parse(argsLine.slice('mcp_servers.browser.args='.length)).includes(login), '한글·공백이 든 경로도 그대로');
});

test('Claude: 브라우저 서버 하나만 붙이고 그 도구만 자동 허용, 명령 실행 모드에서는 허용 목록을 합친다', () => {
  const args = claudeArgs('sonnet', 'sys.md', true, false, false, 'mcp.json');
  assert.deepEqual(args.slice(args.indexOf('--mcp-config'), args.indexOf('--mcp-config') + 2), ['--mcp-config', 'mcp.json']);
  assert.deepEqual(args.slice(args.indexOf('--allowedTools'), args.indexOf('--allowedTools') + 2), ['--allowedTools', 'mcp__browser']);
  assert.ok(args.includes('--strict-mcp-config'), '사용자가 따로 등록한 MCP 서버는 쓰지 않는다');
  const shell = claudeArgs('opus', 'sys.md', true, false, true, 'mcp.json');
  assert.equal(shell.filter((a) => a === '--allowedTools').length, 1);
  assert.deepEqual(shell.slice(shell.indexOf('--allowedTools') + 1, shell.indexOf('--disallowedTools')), ['Bash', 'mcp__browser']);
  assert.ok(!claudeArgs('sonnet', 'sys.md', true).includes('--mcp-config'), '끄면 붙이지 않는다');
});

test('Gemini·Codex: 브라우저 서버만 쓰고, Codex는 그 서버 도구만 묻지 않고 승인한다', () => {
  const g = geminiArgs('g.js', 'default', undefined, false, false, true);
  assert.deepEqual(g.slice(g.indexOf('--allowed-mcp-server-names'), g.indexOf('--allowed-mcp-server-names') + 2), ['--allowed-mcp-server-names', 'browser']);
  assert.ok(!geminiArgs('g.js', 'default').includes('--allowed-mcp-server-names'));
  const c = codexArgs('gpt-x', 'D:\\w', 'D:\\last.txt', { mode: 'headless', server: 'C:\\a b\\browser-mcp.mjs' });
  assert.ok(c.includes('mcp_servers.browser.default_tools_approval_mode="approve"'));
  assert.ok(c.includes('features.code_mode=false'), '도구를 샌드박스 속 JS가 아니라 직접 부르게');
  const argsLine = c.find((a) => a.startsWith('mcp_servers.browser.args='))!;
  assert.deepEqual(JSON.parse(argsLine.slice('mcp_servers.browser.args='.length)), ['C:\\a b\\browser-mcp.mjs', '--browser', 'chrome', '--isolated', '--headless'], 'TOML 배열(JSON과 같은 꼴)로 넘긴다');
  assert.deepEqual(c.slice(c.indexOf('-s'), c.indexOf('-s') + 2), ['-s', 'read-only']);
  assert.ok(!codexArgs('gpt-x', 'D:\\w', 'D:\\last.txt').some((a) => a.startsWith('mcp_servers.')));
});

test('안전 서버: 위험한 도구는 목록에서 빠지고, 불러도 거절된다 (브라우저는 띄우지 않음)', async () => {
  // 강제로 끝난 지난 실행이 남긴 오래된 작업 폴더는 치우고, 최근 것은 남긴다
  const stale = mkdtempSync(join(tmpdir(), 'ai-company-browser-'));
  const fresh = mkdtempSync(join(tmpdir(), 'ai-company-browser-'));
  const sevenHoursAgo = new Date(Date.now() - 7 * 3600_000);
  utimesSync(stale, sevenHoursAgo, sevenHoursAgo);
  const p = spawn(process.execPath, [DEFAULT_BROWSER_SERVER, '--headless', '--isolated'], { stdio: ['pipe', 'pipe', 'ignore'] });
  const replies = new Map<number, { result?: { tools?: { name: string }[]; isError?: boolean; content?: { text: string }[] } }>();
  let buf = '';
  const wait = (id: number) =>
    new Promise<NonNullable<ReturnType<typeof replies.get>>>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`응답 ${id} 없음`)), 30_000);
      const check = () => (replies.has(id) ? (clearTimeout(t), resolve(replies.get(id)!)) : setTimeout(check, 20));
      check();
    });
  p.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const m = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      if (typeof m.id === 'number') replies.set(m.id, m);
    }
  });
  const send = (o: object) => p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`);
  try {
    send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
    await wait(1);
    assert.ok(!existsSync(stale), '6시간 지난 작업 폴더는 치운다');
    assert.ok(existsSync(fresh), '최근 작업 폴더(다른 AI가 쓰는 중일 수 있음)는 남긴다');
    send({ method: 'notifications/initialized' });
    send({ id: 2, method: 'tools/list' });
    const names = (await wait(2)).result!.tools!.map((t) => t.name);
    assert.ok(names.includes('browser_navigate') && names.includes('browser_snapshot'));
    for (const blocked of ['browser_run_code_unsafe', 'browser_file_upload', 'browser_drop', 'browser_evaluate', 'browser_network_request', 'browser_network_requests'])
      assert.ok(!names.includes(blocked), `${blocked}는 목록에 없어야 한다`);
    send({ id: 3, method: 'tools/call', params: { name: 'browser_run_code_unsafe', arguments: { code: 'async () => 1' } } });
    const r = (await wait(3)).result!;
    assert.equal(r.isError, true);
    assert.match(r.content![0]!.text, /안전 규칙으로 막혀/);
  } finally {
    p.stdin.end();
    p.kill();
    rmSync(fresh, { recursive: true, force: true });
  }
});
