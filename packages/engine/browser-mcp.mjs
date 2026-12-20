#!/usr/bin/env node
// AI 회사 브라우저 도구 서버: Playwright MCP를 띄우고, 위험한 도구는 목록에서 빼고 호출도 거절한다.
// Claude·Gemini·Codex가 모두 이 서버를 쓰므로 AI마다 따로 막지 않아도 같은 규칙이 적용된다.
// 사용: node browser-mcp.mjs [Playwright MCP 인자...]   (Playwright MCP 위치는 AI_COMPANY_PLAYWRIGHT_MCP로 바꿀 수 있다)
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';

/** 막는 도구: 내 PC에서 코드 실행, 내 파일 올리기·끌어 놓기, 페이지에서 스크립트 실행, 요청 헤더·본문(로그인 토큰) 보기 */
const BLOCKED_TOOLS = [
  'browser_run_code_unsafe',
  'browser_file_upload',
  'browser_drop',
  'browser_evaluate',
  'browser_network_request',
  'browser_network_requests',
];

const cli = process.env.AI_COMPANY_PLAYWRIGHT_MCP || join(dirname(createRequire(import.meta.url).resolve('@playwright/mcp/package.json')), 'cli.js');

// AI CLI가 이 서버를 강제로 끝내면 아래 정리가 돌지 못한다: 6시간 지난 작업 폴더는 다음 실행 때 치운다
const PREFIX = 'ai-company-browser-';
for (const name of readdirSync(tmpdir())) {
  if (!name.startsWith(PREFIX)) continue;
  const old = join(tmpdir(), name);
  try {
    if (Date.now() - statSync(old).mtimeMs > 6 * 3600_000) rmSync(old, { recursive: true, force: true });
  } catch {
    // 다른 실행이 쓰는 중이거나 이미 지워짐
  }
}

// 작업 폴더는 빈 임시 폴더: Playwright MCP의 파일 접근은 이 폴더 안으로만 제한된다 (--ignore-roots)
const work = mkdtempSync(join(tmpdir(), PREFIX));
const child = spawn(process.execPath, [cli, '--ignore-roots', '--no-webmcp', '--output-dir', join(work, 'out'), ...process.argv.slice(2)], {
  cwd: work,
  stdio: ['pipe', 'pipe', 'inherit'],
  windowsHide: true,
});
const listIds = new Set();
const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);

createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try {
    m = JSON.parse(line);
  } catch {
    child.stdin.write(`${line}\n`);
    return;
  }
  if (m.method === 'tools/list') listIds.add(m.id);
  if (m.method === 'tools/call' && BLOCKED_TOOLS.includes(m.params?.name)) {
    send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: '이 도구는 AI 회사 안전 규칙으로 막혀 있습니다.' }], isError: true } });
    return;
  }
  child.stdin.write(`${line}\n`);
});
process.stdin.on('end', () => child.stdin.end());

createInterface({ input: child.stdout }).on('line', (line) => {
  try {
    const m = JSON.parse(line);
    if (listIds.has(m.id) && Array.isArray(m.result?.tools)) {
      listIds.delete(m.id);
      m.result.tools = m.result.tools.filter((t) => !BLOCKED_TOOLS.includes(t.name));
      line = JSON.stringify(m);
    }
  } catch {
    // JSON이 아닌 줄은 그대로 넘긴다
  }
  process.stdout.write(`${line}\n`);
});

child.on('exit', (code) => {
  rmSync(work, { recursive: true, force: true, maxRetries: 3 });
  process.exit(code ?? 0);
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill());
