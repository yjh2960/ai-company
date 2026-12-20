import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ClaudeAdapter } from '../../../packages/engine/src/adapters/claude.ts';
import { CodexAdapter } from '../../../packages/engine/src/adapters/codex.ts';
import { GeminiAdapter } from '../../../packages/engine/src/adapters/gemini.ts';
import { MockAdapter } from '../../../packages/engine/src/adapters/mock.ts';
import { loadTickets } from '../src/main/tickets.ts';
import { defaultImplementer, parseNumstat, WorkRunner } from '../src/main/work.ts';
import type { Company, Ticket } from '../src/shared/types.ts';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

async function setup(o: { assigneeKind?: string; gitRepo?: boolean } = {}) {
  const project = mkdtempSync(join(tmpdir(), 'work-proj-'));
  writeFileSync(join(project, 'README.md'), '# 프로젝트\n');
  if (o.gitRepo !== false) {
    git(project, 'init', '-q', '-b', 'main');
    git(project, 'config', 'user.name', 'tester');
    git(project, 'config', 'user.email', 'tester@example.invalid');
    git(project, 'add', '-A');
    git(project, 'commit', '-q', '-m', 'init');
  }
  const runsDir = mkdtempSync(join(tmpdir(), 'work-runs-'));
  const ticket: Ticket = { id: 'T-001', title: '안내 문구 추가', status: 'todo', order: 1, createdAt: 't', by: 'owner', log: [], assignee: '클로드', reviewer: '제미니' };
  await mkdir(runsDir, { recursive: true });
  await writeFile(join(runsDir, 'tickets.json'), JSON.stringify({ tickets: [ticket] }));
  const company = {
    version: 1,
    work: '시험',
    project,
    createdAt: 't',
    staff: [
      { name: '의장', role: 'chair', kind: 'claude', model: 'opus', inMeetings: false, reason: '' },
      { name: '클로드', role: 'developer', kind: o.assigneeKind ?? 'claude', model: 'sonnet', inMeetings: true, reason: '' },
      { name: '제미니', role: 'reviewer', kind: 'gemini', model: 'default', inMeetings: true, reason: '' },
    ],
  } as unknown as Company;
  return { project, runsDir, company };
}

/** 담당 흉내: 작업 폴더에 파일을 쓰고 보고한다 */
const writer = (files: Record<string, string>) => (_spec: string, cwd: string) =>
  new MockAdapter('m', () => {
    for (const [name, body] of Object.entries(files)) writeFileSync(join(cwd, name), body);
    return '## 한 일\n- 안내 문구를 추가했습니다';
  });
const okReviewer = () => new MockAdapter('m', () => '{"ok": true, "summary": "문제 없음", "issues": []}');

test('구현 → 검토 → 병합: 원본은 병합 전까지 그대로, 병합하면 반영되고 작업 폴더·브랜치는 정리된다', async () => {
  const { project, runsDir, company } = await setup();
  let changes = 0;
  const w = new WorkRunner({ runsDir, company: async () => company, implementer: writer({ 'NOTICE.md': '안내\n' }), reviewer: okReviewer, onChange: () => changes++ });
  await w.start('T-001');
  assert.equal((await loadTickets(runsDir))[0]!.status, 'doing');
  await w.settle();
  const t = (await loadTickets(runsDir))[0]!;
  assert.equal(t.status, 'review');
  assert.equal(t.work!.state, 'ready');
  assert.deepEqual(t.work!.files, [{ path: 'NOTICE.md', added: 1, removed: 0 }]);
  assert.match(t.work!.diff!, /\+안내/);
  assert.equal(t.work!.review!.ok, true);
  assert.ok(!existsSync(join(project, 'NOTICE.md')), '병합 전에는 원본 프로젝트가 바뀌지 않는다');
  assert.ok(existsSync(join(t.work!.dir, 'NOTICE.md')), '작업 폴더에만 있다');
  assert.equal(git(project, 'log', '-1', '--format=%an', t.work!.branch), 'AI 회사 · 클로드', '작업 커밋은 AI 이름으로');
  assert.ok(changes >= 3, '단계마다 화면에 알린다');

  await w.merge('T-001');
  const after = (await loadTickets(runsDir))[0]!;
  assert.equal(after.status, 'done');
  assert.equal(after.work!.state, 'merged');
  assert.equal(readFileSync(join(project, 'NOTICE.md'), 'utf8').replace(/\r\n/g, '\n'), '안내\n', '(이 PC의 git은 줄 끝을 CRLF로 꺼낼 수 있다)');
  assert.ok(!existsSync(after.work!.dir), '작업 폴더 정리');
  assert.equal(git(project, 'branch', '--list', 'ai-work/t-001'), '', '작업 브랜치 정리');
  assert.match(git(project, 'log', '-1', '--format=%s'), /AI 작업 병합: T-001/);
});

test('버리기: 작업 폴더·브랜치를 지우고 업무는 대기로, 원본은 그대로', async () => {
  const { project, runsDir, company } = await setup();
  const w = new WorkRunner({ runsDir, company: async () => company, implementer: writer({ 'X.md': 'x\n' }), reviewer: okReviewer });
  await w.start('T-001');
  await w.settle();
  await w.discard('T-001');
  const t = (await loadTickets(runsDir))[0]!;
  assert.equal(t.status, 'todo');
  assert.equal(t.work!.state, 'discarded');
  assert.ok(!existsSync(join(project, 'X.md')));
  assert.equal(git(project, 'branch', '--list', 'ai-work/t-001'), '');
  // 다시 맡길 수 있다
  await w.start('T-001');
  await w.settle();
  assert.equal((await loadTickets(runsDir))[0]!.work!.state, 'ready');
});

test('바뀐 것이 없거나 비밀 파일 이름을 만들면 실패로 남기고 정리한다', async () => {
  for (const [files, why] of [[{}, /바뀐 파일이 없습니다/], [{ '.env': 'DUMMY=1\n' }, /비밀 파일/]] as const) {
    const { project, runsDir, company } = await setup();
    const w = new WorkRunner({ runsDir, company: async () => company, implementer: writer(files), reviewer: okReviewer });
    await w.start('T-001');
    await w.settle();
    const t = (await loadTickets(runsDir))[0]!;
    assert.equal(t.status, 'todo');
    assert.equal(t.work!.state, 'failed');
    assert.match(t.work!.error!, why);
    assert.equal(git(project, 'branch', '--list', 'ai-work/t-001'), '');
  }
});

test('담당의 AI에 맞춰 쓰기 모드로 띄운다: Gemini는 Gemini로, Codex는 Codex로, 나머지는 Claude로', () => {
  assert.ok(defaultImplementer('gemini:default', tmpdir()) instanceof GeminiAdapter);
  assert.ok(defaultImplementer('codex:gpt-6-luna', tmpdir()) instanceof CodexAdapter);
  assert.ok(defaultImplementer('claude:sonnet', tmpdir()) instanceof ClaudeAdapter);
});

test('맡길 수 없는 경우: 구현 못 하는 AI, MXC 격리가 없는 PC의 Codex, git이 아닌 프로젝트, 이미 다른 작업 중', async () => {
  const local = await setup({ assigneeKind: 'ollama' });
  await assert.rejects(new WorkRunner({ runsDir: local.runsDir, company: async () => local.company }).start('T-001'), /Claude·Gemini·Codex 직원만/);
  const codex = await setup({ assigneeKind: 'codex' });
  await assert.rejects(new WorkRunner({ runsDir: codex.runsDir, company: async () => codex.company, codexSandbox: async () => 'legacy' }).start('T-001'), /MXC/);

  const plain = await setup({ gitRepo: false });
  await assert.rejects(new WorkRunner({ runsDir: plain.runsDir, company: async () => plain.company }).start('T-001'), /git 저장소/);

  const { runsDir, company } = await setup();
  let release!: () => void;
  const slow = () => new MockAdapter('m', () => new Promise<string>((r) => (release = () => r('끝'))));
  const w = new WorkRunner({ runsDir, company: async () => company, implementer: slow, reviewer: okReviewer });
  await w.start('T-001');
  await assert.rejects(w.start('T-001'), /작업 중/);
  release();
  await w.settle();
});

test('중단: 실행 중인 AI를 끄고 작업 폴더·브랜치를 치운 뒤 업무는 대기로', async () => {
  const { project, runsDir, company } = await setup();
  const waiting = () =>
    ({
      kind: 'mock',
      model: 'm',
      ask: ({ signal }: { signal?: AbortSignal }) =>
        new Promise((_, reject) => signal?.addEventListener('abort', async () => reject(new (await import('../../../packages/engine/src/process.ts')).AbortError()))),
    }) as never;
  const w = new WorkRunner({ runsDir, company: async () => company, implementer: waiting, reviewer: okReviewer });
  await w.start('T-001');
  await w.stop('T-001');
  const t = (await loadTickets(runsDir))[0]!;
  assert.equal(t.status, 'todo');
  assert.equal(t.work!.state, 'failed');
  assert.match(t.work!.error!, /대표가 중단/);
  assert.equal(git(project, 'branch', '--list', 'ai-work/t-001'), '');
  assert.equal(w.busyId, undefined);
});

test('numstat 읽기', () => {
  assert.deepEqual(parseNumstat('3\t1\tsrc/a.ts\n-\t-\tbin.png\n'), [
    { path: 'src/a.ts', added: 3, removed: 1 },
    { path: 'bin.png', added: 0, removed: 0 },
  ]);
});
