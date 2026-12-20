#!/usr/bin/env node
// AI 브라우저 로그인 창: 대표가 이 창에서 AI가 쓸 사이트에 로그인하고 창을 닫으면, 로그인(쿠키·사이트 저장소)을 파일에 저장한다.
// AI 직원의 브라우저(browser-mcp.mjs)는 이 파일을 --storage-state로 불러 같은 로그인으로 페이지를 읽는다.
// 평소 쓰는 Chrome 프로필과는 따로다. 이미 저장된 로그인이 있으면 불러온 채로 열어 사이트를 더할 수 있다.
// 사용: node browser-login.mjs <저장 파일>   (표준 입력이 닫혀도 저장하고 닫는다: 앱을 끌 때)
import { existsSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const file = process.argv[2];
if (!file) {
  console.error('저장 파일 경로가 필요합니다');
  process.exit(2);
}
const { chromium } = createRequire(import.meta.url)('playwright-core');

const GUIDE = `<!doctype html><meta charset="utf-8"><title>AI 브라우저 로그인</title>
<body style="font:16px/1.6 system-ui,sans-serif;max-width:640px;margin:48px auto;padding:0 24px;color:#222">
<h1 style="font-size:22px">AI 브라우저 로그인</h1>
<p>주소창에 사이트 주소를 넣고, AI 직원이 쓸 계정으로 로그인하세요. 여러 사이트에 로그인해도 됩니다.</p>
<p><b>다 했으면 이 창을 닫으세요.</b> 닫을 때 로그인이 저장됩니다.</p>
<p style="color:#666">평소 쓰는 Chrome과는 따로입니다. AI 직원은 이 로그인으로 페이지를 읽기만 하고, 글쓰기·결제·설정 바꾸기는 하지 않게 되어 있습니다.</p>
</body>`;

const browser = await chromium.launch({ channel: 'chrome', headless: false });
const context = await browser.newContext({ viewport: null, ...(existsSync(file) ? { storageState: file } : {}) });

// 창이 닫힌 뒤에는 로그인을 읽을 수 없어서, 열려 있는 동안 2초마다·페이지를 열 때마다 최신 상태를 잡아 둔다
let latest;
const snap = async () => {
  try {
    latest = await context.storageState();
  } catch {
    // 창이 닫히는 중
  }
};
let done = false;
const finish = async () => {
  if (done) return;
  done = true;
  clearInterval(timer);
  await snap();
  if (latest) {
    writeFileSync(`${file}.tmp`, JSON.stringify(latest), 'utf8');
    renameSync(`${file}.tmp`, file);
  }
  process.stdout.write(`${JSON.stringify({ saved: Boolean(latest) })}\n`);
  await browser.close().catch(() => {});
  process.exit(0);
};
const timer = setInterval(() => void snap(), 2000);
const watched = new WeakSet();
const watch = (p) => {
  if (watched.has(p)) return;
  watched.add(p);
  p.on('load', () => void snap());
  // 마지막 탭(창)을 닫으면 끝
  p.on('close', () => {
    if (!context.pages().length) void finish();
  });
};
context.on('page', watch);
browser.on('disconnected', () => void finish());
process.stdin.on('end', () => void finish());
process.stdin.resume();

const page = await context.newPage();
watch(page);
await page.setContent(GUIDE);
await snap();
