// 맡기기의 코드 작업 폴더: 원본과 떨어진 git worktree에서 코드 담당이 고치고, 메인은 그 폴더에서 테스트를 돌린다.
// 테스트에 필요한 패키지(node_modules)는 원본 것을 바로 가기(junction)로 연결한다 (대표 결정 2026-12-20).
// 지울 때는 바로 가기를 먼저 끊어, 원본 패키지가 함께 지워지지 않게 한다.
import { existsSync, lstatSync, readdirSync, rmdirSync, symlinkSync, unlinkSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { isSecretName } from '../../../../packages/engine/src/evidence.ts';
import type { CodeFiles } from '../../../../packages/engine/src/delegate.ts';
import type { Git } from './work.ts';
import { parseNumstat } from './work.ts';

const MAX_DIFF = 40_000;
const SKIP = new Set(['node_modules', '.git', 'out', 'dist', 'build', 'release', 'runs']);

async function ok(git: Git, args: string[], cwd: string, what: string): Promise<string> {
  const r = await git(args, cwd);
  if (r.code !== 0) throw new Error(`${what}: ${(r.stderr || r.stdout).trim().slice(0, 400)}`);
  return r.stdout.trim();
}

/** 원본에서 node_modules가 있는 폴더 (프로젝트 기준 상대 경로, 깊이 3까지) */
export function packageDirs(project: string, depth = 3): string[] {
  const out: string[] = [];
  const walk = (dir: string, d: number) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (entries.some((e) => e.name === 'node_modules' && e.isDirectory())) out.push(relative(project, dir));
    if (d >= depth) return;
    for (const e of entries) if (e.isDirectory() && !SKIP.has(e.name) && !e.name.startsWith('.')) walk(join(dir, e.name), d + 1);
  };
  walk(project, 0);
  return out;
}

/** 작업 폴더에 원본 node_modules를 바로 가기로 연결한다 (설치 없이 테스트) */
export function linkPackages(project: string, dir: string): string[] {
  const links: string[] = [];
  for (const rel of packageDirs(project)) {
    const at = join(dir, rel);
    const link = join(at, 'node_modules');
    if (!existsSync(at) || existsSync(link)) continue;
    symlinkSync(join(project, rel, 'node_modules'), link, 'junction');
    links.push(link);
  }
  return links;
}

/** 작업 폴더의 패키지 바로 가기를 끊는다 (바로 가기만 지우고 원본은 건드리지 않는다) */
export function unlinkPackages(project: string, dir: string): void {
  for (const rel of packageDirs(project)) {
    const link = join(dir, rel, 'node_modules');
    try {
      if (!lstatSync(link).isSymbolicLink()) continue;
    } catch {
      continue;
    }
    try {
      unlinkSync(link);
    } catch {
      rmdirSync(link);
    }
  }
}

/** 작업 폴더(worktree)와 작업 브랜치를 만든다 */
export async function createWorkspace(git: Git, project: string, runsDir: string, id: string): Promise<{ dir: string; branch: string; base: string }> {
  const base = await ok(git, ['rev-parse', 'HEAD'], project, '현재 커밋을 읽지 못했습니다');
  const branch = `ai-task/${id}`;
  const dir = join(runsDir, 'work', id);
  await ok(git, ['worktree', 'add', '-B', branch, dir, base], project, '작업 폴더를 만들지 못했습니다');
  linkPackages(project, dir);
  return { dir, branch, base };
}

/** 바뀐 내용을 작업 브랜치에 저장하고, 시작 커밋부터의 누적 변경을 돌려준다 (node_modules·비밀 파일은 받지 않는다) */
export async function commitWorkspace(git: Git, dir: string, base: string, message: string, author: string): Promise<CodeFiles> {
  await ok(git, ['add', '-A', '--', '.', ':(exclude,glob)**/node_modules', ':(exclude,glob)**/node_modules/**'], dir, '바뀐 파일을 모으지 못했습니다');
  const staged = parseNumstat(await ok(git, ['diff', '--cached', '--numstat'], dir, '바뀐 내용을 읽지 못했습니다'));
  const secret = staged.filter((f) => isSecretName(basename(f.path)) || /(^|\/)\.git(\/|$)/.test(f.path));
  if (secret.length) {
    await git(['reset', '-q'], dir);
    throw new Error(`비밀 파일 이름의 변경은 받지 않습니다: ${secret.map((f) => f.path).join(', ')}`);
  }
  if (staged.length) await ok(git, ['-c', `user.name=AI 회사 · ${author}`, '-c', 'user.email=ai-company@localhost', 'commit', '-q', '-m', message], dir, '작업 브랜치에 저장하지 못했습니다');
  const commit = await ok(git, ['rev-parse', 'HEAD'], dir, '커밋을 읽지 못했습니다');
  const files = parseNumstat(await ok(git, ['diff', '--numstat', base, commit], dir, '누적 변경을 읽지 못했습니다'));
  const diff = await ok(git, ['diff', base, commit], dir, '누적 변경을 읽지 못했습니다');
  return { files, diff: diff.length > MAX_DIFF ? `${diff.slice(0, MAX_DIFF)}\n… (${diff.length - MAX_DIFF}자 생략)` : diff, commit };
}

/** 작업 폴더를 치운다. 패키지 바로 가기를 먼저 끊는다. 브랜치는 merged(병합됨)면 지우고, keep이면 남긴다(취소로 되살릴 수 있게) */
export async function removeWorkspace(git: Git, project: string, w: { dir: string; branch: string }, branch: 'merged' | 'force' | 'keep'): Promise<void> {
  if (existsSync(w.dir)) {
    unlinkPackages(project, w.dir);
    await git(['worktree', 'remove', '--force', w.dir], project);
  }
  await git(['worktree', 'prune'], project);
  if (branch !== 'keep') await git(['branch', branch === 'merged' ? '-d' : '-D', w.branch], project);
}

/** 대표 승인: 작업 브랜치를 지금 브랜치에 병합한다 (push 안 함). 충돌하면 되돌리고 오류 */
export async function mergeWork(git: Git, project: string, branch: string, message: string): Promise<string> {
  const r = await git(['merge', '--no-ff', '--no-edit', '-m', message, branch], project);
  if (r.code !== 0) {
    await git(['merge', '--abort'], project);
    throw new Error(`병합하지 못했습니다. 프로젝트에 커밋하지 않은 변경이 같은 파일에 있으면 먼저 정리하세요. (${(r.stderr || r.stdout).trim().slice(0, 300)})`);
  }
  return ok(git, ['rev-parse', 'HEAD'], project, '병합 커밋을 읽지 못했습니다');
}

/** 결재 취소: 병합(또는 되돌림)을 지우지 않고, 그 내용을 되돌리는 새 커밋을 만든다 */
export async function revertCommit(git: Git, project: string, sha: string, isMerge: boolean): Promise<string> {
  const r = await git(['revert', '--no-edit', ...(isMerge ? ['-m', '1'] : []), sha], project);
  if (r.code !== 0) {
    await git(['revert', '--abort'], project);
    throw new Error(`되돌리지 못했습니다. 그 뒤에 같은 곳이 또 바뀌었으면 직접 정리해야 합니다. (${(r.stderr || r.stdout).trim().slice(0, 300)})`);
  }
  return ok(git, ['rev-parse', 'HEAD'], project, '되돌린 커밋을 읽지 못했습니다');
}
