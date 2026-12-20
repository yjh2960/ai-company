import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runProcess } from '../../../packages/engine/src/process.ts';
import { commitWorkspace, createWorkspace, mergeWork, packageDirs, removeWorkspace, revertCommit } from '../src/main/taskWorkspace.ts';
import type { Git } from '../src/main/work.ts';

const git: Git = (args, cwd) => runProcess('git', args, { cwd, timeoutMs: 60_000 });
const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const text = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

function project() {
  const p = mkdtempSync(join(tmpdir(), 'ws-proj-'));
  writeFileSync(join(p, '.gitignore'), 'node_modules/\n');
  mkdirSync(join(p, 'app', 'node_modules', 'pkg'), { recursive: true });
  writeFileSync(join(p, 'app', 'node_modules', 'pkg', 'index.js'), 'module.exports = 1;\n');
  writeFileSync(join(p, 'app', 'greet.ts'), 'export const greet = (n: string) => "hi " + n;\n');
  sh(p, 'init', '-q', '-b', 'main');
  sh(p, 'config', 'user.name', 'tester');
  sh(p, 'config', 'user.email', 'tester@example.invalid');
  sh(p, 'add', '-A');
  sh(p, 'commit', '-q', '-m', 'init');
  const runs = mkdtempSync(join(tmpdir(), 'ws-runs-'));
  return { p, runs };
}

test('작업 폴더: 원본 패키지를 바로 가기로 연결하고, 지워도 원본 패키지는 그대로 남는다', async () => {
  const { p, runs } = project();
  assert.deepEqual(packageDirs(p), ['app']);
  const ws = await createWorkspace(git, p, runs, 't1');
  const link = join(ws.dir, 'app', 'node_modules');
  assert.ok(lstatSync(link).isSymbolicLink(), '패키지는 바로 가기');
  assert.ok(existsSync(join(link, 'pkg', 'index.js')), '설치 없이 쓸 수 있다');
  writeFileSync(join(ws.dir, 'app', 'greet.ts'), 'export const greet = (n: string) => (n ? "hi " + n : "hi there");\n');
  const code = await commitWorkspace(git, ws.dir, ws.base, '빈 이름 처리', 'Claude');
  assert.deepEqual(code.files.map((f) => f.path), ['app/greet.ts'], 'node_modules는 저장하지 않는다');
  assert.match(code.diff, /hi there/);
  assert.equal(sh(p, 'log', '-1', '--format=%an', ws.branch), 'AI 회사 · Claude');
  assert.ok(!text(join(p, 'app', 'greet.ts')).includes('hi there'), '원본은 그대로');
  await removeWorkspace(git, p, ws, 'force');
  assert.ok(!existsSync(ws.dir));
  assert.ok(existsSync(join(p, 'app', 'node_modules', 'pkg', 'index.js')), '원본 패키지는 지워지지 않는다');
  assert.equal(sh(p, 'branch', '--list', ws.branch), '');
});

test('비밀 파일 이름의 변경은 저장하지 않는다', async () => {
  const { p, runs } = project();
  const ws = await createWorkspace(git, p, runs, 't2');
  writeFileSync(join(ws.dir, 'app', 'server.pem'), 'x');
  await assert.rejects(commitWorkspace(git, ws.dir, ws.base, 'm', 'Claude'), /비밀 파일/);
  await removeWorkspace(git, p, ws, 'force');
});

test('승인 = 병합, 결재 취소 = 되돌리는 커밋, 다시 승인 = 되돌림을 되돌리기', async () => {
  const { p, runs } = project();
  const ws = await createWorkspace(git, p, runs, 't3');
  writeFileSync(join(ws.dir, 'app', 'greet.ts'), 'export const greet = () => "hi there";\n');
  await commitWorkspace(git, ws.dir, ws.base, '고침', 'Claude');
  await removeWorkspace(git, p, ws, 'keep');
  assert.ok(sh(p, 'branch', '--list', ws.branch).includes(ws.branch), '반려·수정 요청 때는 브랜치를 남긴다');

  const merged = await mergeWork(git, p, ws.branch, 'AI 작업 병합');
  assert.match(text(join(p, 'app', 'greet.ts')), /hi there/);
  const reverted = await revertCommit(git, p, merged, true);
  assert.ok(!text(join(p, 'app', 'greet.ts')).includes('hi there'), '되돌리는 커밋으로 원래대로');
  assert.match(sh(p, 'log', '--format=%s', '-3'), /Revert/, '기록은 지우지 않고 남긴다');
  await revertCommit(git, p, reverted, false);
  assert.match(text(join(p, 'app', 'greet.ts')), /hi there/, '다시 승인하면 되돌림을 되돌린다');
});

test('결재와 연결: 맡긴 일 승인 = 병합, 결재 취소 = 되돌리는 커밋, 다시 승인 = 다시 반영, 반려 = 작업 폴더만 치움', async () => {
  const { decide, undo } = await import('../src/main/approvals.ts');
  const { writeFile, mkdir } = await import('node:fs/promises');
  const setupTask = async (taskId: string) => {
    const { p, runs } = project();
    const ws = await createWorkspace(git, p, runs, taskId);
    writeFileSync(join(ws.dir, 'app', 'greet.ts'), 'export const greet = () => "hi there";\n');
    const code = await commitWorkspace(git, ws.dir, ws.base, '고침', 'Claude');
    const id = `20261220-1200${taskId.slice(-2)}-meeting`;
    await mkdir(join(runs, id), { recursive: true });
    const ev = [
      { ts: '2026-12-20T03:00:00.000Z', type: 'meeting.started', agenda: { topic: '고치기', constraints: [], readableDir: p, mode: 'task' }, chair: { id: 'chair', name: '메인', kind: 'claude', model: 'opus' }, debaters: [] },
      { ts: '2026-12-20T03:01:00.000Z', type: 'verdict', verdict: { conclusion: '고쳤음', todo_draft: [] }, work: { dir: ws.dir, branch: ws.branch, base: ws.base, commit: code.commit, files: code.files } },
      { ts: '2026-12-20T03:02:00.000Z', type: 'meeting.ended', decisionFile: join(runs, id, 'decision.md') },
    ];
    await writeFile(join(runs, id, 'events.jsonl'), ev.map((e) => JSON.stringify(e)).join('\n') + '\n');
    await writeFile(join(runs, id, 'decision.md'), '# 맡긴 일 결과\n\n상태: **대표 결재 대기**\n');
    let t = Date.parse('2026-12-20T03:05:00.000Z');
    const deps = { runsDir: runs, defaultProject: p, startFollowUp: async () => ({ id: 'x' }), git, now: () => new Date((t += 1000)) };
    return { p, ws, id, deps };
  };

  const a = await setupTask('t41');
  const approved = await decide(a.deps, a.id, { decision: 'approved' });
  assert.ok(approved.merged && approved.mergeKind === 'merge');
  assert.match(text(join(a.p, 'app', 'greet.ts')), /hi there/, '승인하면 원본에 반영');
  assert.ok(!existsSync(a.ws.dir), '병합 뒤 작업 폴더 정리');
  const undone = await undo(a.deps, a.id);
  assert.ok(undone.reverted);
  assert.ok(!text(join(a.p, 'app', 'greet.ts')).includes('hi there'), '결재 취소 = 되돌리는 커밋');
  const again = await decide(a.deps, a.id, { decision: 'approved' });
  assert.equal(again.mergeKind, 'revert');
  assert.match(text(join(a.p, 'app', 'greet.ts')), /hi there/, '다시 승인하면 다시 반영');

  const b = await setupTask('t42');
  await decide(b.deps, b.id, { decision: 'rejected', comment: '필요 없음' });
  assert.ok(!existsSync(b.ws.dir), '반려하면 작업 폴더 정리');
  assert.ok(sh(b.p, 'branch', '--list', b.ws.branch).includes(b.ws.branch), '브랜치는 남겨 결재 취소 후 다시 승인할 수 있게');
  assert.ok(!text(join(b.p, 'app', 'greet.ts')).includes('hi there'), '반려하면 원본은 그대로');
  await undo(b.deps, b.id);
  await decide(b.deps, b.id, { decision: 'approved' });
  assert.match(text(join(b.p, 'app', 'greet.ts')), /hi there/, '반려를 취소하고 승인하면 남겨 둔 브랜치를 병합');
});
