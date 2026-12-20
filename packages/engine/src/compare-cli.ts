import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { compareReport, compareTask, type CompareTask, type TaskResult } from './compare.ts';
import { runMeeting } from './meeting.ts';
import { DEFAULT_CHAIR, DEFAULT_DEBATERS, makeAdapter, makeParticipant } from './participants.ts';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

const USAGE = `사용법:
  npm run compare -- [옵션]

옵션:
  --tasks <파일>        과제 목록 JSON (기본: compare/tasks.json)
  --only <id,id>       이 과제만
  --limit <수>         앞에서부터 이만큼만
  --solo <종류:모델>    단독으로 풀 AI (기본: claude:sonnet)
  --judge <종류:모델>   익명 심판 (기본: gemini:default)
  --chair / --debater  회의 의장·토론자 (기본: 앱 기본 배치)
  --rounds <수>        회의 최대 라운드 (기본 2)
  --max-calls <수>     회의 하나의 호출 상한 (기본 12)
  --project <폴더>     근거로 읽을 프로젝트 (기본: 저장소)
  --out <폴더>         기록 위치 (기본: <저장소>/runs)`;

const stamp = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

async function main() {
  const { values } = parseArgs({
    options: {
      tasks: { type: 'string' },
      only: { type: 'string' },
      limit: { type: 'string' },
      solo: { type: 'string' },
      judge: { type: 'string' },
      chair: { type: 'string' },
      debater: { type: 'string', multiple: true },
      rounds: { type: 'string' },
      'max-calls': { type: 'string' },
      project: { type: 'string' },
      out: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return;
  }
  let tasks = JSON.parse(await readFile(values.tasks ?? fileURLToPath(new URL('../compare/tasks.json', import.meta.url)), 'utf8')) as CompareTask[];
  if (values.only) tasks = tasks.filter((t) => values.only!.split(',').includes(t.id));
  if (values.limit) tasks = tasks.slice(0, Number(values.limit));
  if (!tasks.length) throw new Error('돌릴 과제가 없습니다');

  const project = resolve(values.project ?? REPO_ROOT);
  const opts = { cwd: project, timeoutMs: 600_000, readFiles: true };
  const soloSpec = values.solo ?? 'claude:sonnet';
  const judgeSpec = values.judge ?? 'gemini:default';
  const chairSpec = values.chair ?? DEFAULT_CHAIR;
  const debaterSpecs = values.debater?.length ? values.debater : DEFAULT_DEBATERS;
  // 비교용 회의는 따로 모아 둔다 (runs/ 바로 아래가 아니라 결재함에 쌓이지 않는다)
  const at = new Date();
  const dir = resolve(values.out ?? join(REPO_ROOT, 'runs'), `${stamp(at)}-compare`);
  await mkdir(dir, { recursive: true });

  const controller = new AbortController();
  process.once('SIGINT', () => {
    console.log('\n중단 요청 — 실행 중인 AI를 종료합니다');
    controller.abort();
  });
  console.log(`과제 ${tasks.length}개 · 단독 ${soloSpec} · 회의 의장 ${chairSpec} + ${debaterSpecs.join(', ')} · 심판 ${judgeSpec}`);

  const results: TaskResult[] = [];
  for (const t of tasks) {
    const r = await compareTask(t, {
      solo: makeAdapter(soloSpec, opts),
      judge: makeAdapter(judgeSpec, { ...opts, readFiles: false }),
      readableDir: project,
      signal: controller.signal,
      onProgress: (m) => console.log(m),
      runCompany: (task, signal) =>
        runMeeting({
          agenda: { topic: task.topic, constraints: task.constraints ?? [], readableDir: project },
          chair: makeParticipant('chair', chairSpec, opts),
          debaters: debaterSpecs.map((s, i) => makeParticipant(`debater-${i + 1}`, s, opts)),
          maxRounds: Number(values.rounds ?? 2),
          minRounds: 1,
          maxCalls: Number(values['max-calls'] ?? 12),
          rolesDir: join(REPO_ROOT, 'org', 'roles'),
          outDir: join(dir, 'meetings', task.id),
          signal,
        }),
    });
    results.push(r);
    console.log(`  → ${t.id}: ${r.outcome} (단독 ${r.soloScore ?? '-'} · 회의 ${r.companyScore ?? '-'})`);
    // 중간에 끊겨도 여기까지의 결과는 남긴다
    await writeFile(join(dir, 'results.json'), JSON.stringify(results, null, 2), 'utf8');
  }
  const report = compareReport(results, { solo: soloSpec, judge: judgeSpec, company: `${chairSpec} + ${debaterSpecs.join(', ')}`, at });
  await writeFile(join(dir, 'report.md'), report, 'utf8');
  const reportCopy = join(REPO_ROOT, 'reports', `${at.toISOString().slice(0, 10)}-compare-${stamp(at).slice(9, 13)}.md`);
  await writeFile(reportCopy, report, 'utf8');
  console.log(`\n보고서: ${reportCopy}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
