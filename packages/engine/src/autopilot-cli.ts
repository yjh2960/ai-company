// 터미널에서 자율 모드 실행: npm run autopilot -- --focus "맡은 일" --hours 8
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runAutopilot } from './autopilot.ts';
import { EventLog } from './eventlog.ts';
import { recentMeetings } from './history.ts';
import { runMeeting } from './meeting.ts';
import { DEFAULT_CHAIR, DEFAULT_DEBATERS, makeAdapter, makeParticipant, runFolderName } from './participants.ts';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

const USAGE = `사용법:
  npm run autopilot -- --focus "회사가 맡은 일" [옵션]

옵션:
  --focus <글>          회사가 맡은 일 (필수)
  --goal <improve|revenue>  improve: 프로젝트 개선 (기본) · revenue: 돈 버는 방법 찾기
  --brief <글>          대표 메모: 예산·선호·피할 것 (선택)
  --hours <수>          이 시간 동안만 새 사이클을 연다 (기본 8)
  --cycles <수>         최대 사이클(회의) 수 (기본 6)
  --max-calls <수>      전체 AI 호출 상한 (기본 150)
  --meeting-calls <수>  회의 한 번의 호출 상한 (기본 16)
  --rounds <수>         회의 최대 라운드 (기본 2)
  --min-rounds <수>     회의 최소 라운드 (기본 1)
  --debater <종류:모델>  토론자 (여러 번, 기본: claude:sonnet, codex:gpt-6-luna, gemini:default)
  --chair <종류:모델>    메인 AI·의장 (기본: claude:opus)
  --project <폴더>      AI가 읽는 프로젝트 (기본: 저장소)
  --out <폴더>          기록 위치 (기본: <저장소>/runs)

결론은 모두 결재 대기로 쌓이고, 코드를 직접 고치거나 병합하지 않으며 결제·계정·외부 게시도 하지 않습니다. Ctrl+C로 언제든 멈춥니다.`;

async function main() {
  const { values } = parseArgs({
    options: {
      focus: { type: 'string' },
      goal: { type: 'string' },
      brief: { type: 'string' },
      hours: { type: 'string' },
      cycles: { type: 'string' },
      'max-calls': { type: 'string' },
      'meeting-calls': { type: 'string' },
      rounds: { type: 'string' },
      'min-rounds': { type: 'string' },
      debater: { type: 'string', multiple: true },
      chair: { type: 'string' },
      project: { type: 'string' },
      out: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help || !values.focus) {
    console.log(USAGE);
    process.exit(values.help ? 0 : 1);
  }
  const goal = values.goal ?? 'improve';
  if (goal !== 'revenue' && goal !== 'improve') {
    console.error('--goal은 revenue 또는 improve 입니다');
    process.exit(1);
  }
  const project = resolve(values.project ?? REPO_ROOT);
  const runsDir = resolve(values.out ?? join(REPO_ROOT, 'runs'));
  const rolesDir = join(REPO_ROOT, 'org', 'roles');
  const opts = { cwd: project, timeoutMs: 600_000, readFiles: true };
  const chairSpec = values.chair ?? DEFAULT_CHAIR;
  const debaterSpecs = values.debater?.length ? values.debater : DEFAULT_DEBATERS;
  const rounds = Number(values.rounds ?? 2);
  const minRounds = Number(values['min-rounds'] ?? 1);

  const controller = new AbortController();
  process.once('SIGINT', () => {
    console.log('\n중단 요청 — 지금 회의의 AI를 종료하고 멈춥니다');
    controller.abort();
  });

  const logDir = join(runsDir, runFolderName(new Date()).replace(/-meeting$/, '-autopilot'));
  await mkdir(logDir, { recursive: true });
  const log = new EventLog(join(logDir, 'events.jsonl'), (e) => {
    const line: Record<string, () => string> = {
      'autopilot.started': () => `자율 모드 시작 (${goal === 'revenue' ? '수익 찾기' : '프로젝트 개선'}) — 맡은 일: ${values.focus}`,
      'autopilot.planning': () => `\n[${e.cycle}] 메인 AI가 다음 안건을 찾는 중…`,
      'autopilot.plan': () => `[${e.cycle}] 안건(${e.category}): ${e.topic}\n    이유: ${e.why}`,
      'autopilot.duplicate': () => `[${e.cycle}] 최근 회의와 겹쳐 다시 고름: ${e.topic}`,
      'autopilot.meeting': () => `[${e.cycle}] 회의 끝 — 채택 ${e.adopted ?? '-'} · 호출 ${e.calls} (누적 ${e.totalCalls}) · ${e.meetingId}`,
      'autopilot.error': () => `[${e.cycle}] ⚠ ${e.step} 실패: ${e.error}`,
      'autopilot.nothing': () => `메인 AI 판단: 지금 할 가치가 있는 일이 없음 — ${e.reason}`,
      'autopilot.stopped': () => `\n자율 모드 종료 (${e.reason}) — 사이클 ${e.cycles}, 호출 ${e.calls}`,
    };
    const f = line[e.type];
    if (f) console.log(f());
  });

  const result = await runAutopilot({
    planner: makeAdapter(chairSpec, opts),
    focus: values.focus,
    goal,
    brief: values.brief,
    readableDir: project,
    limits: {
      maxCycles: Number(values.cycles ?? 6),
      maxCalls: Number(values['max-calls'] ?? 150),
      until: new Date(Date.now() + Number(values.hours ?? 8) * 3600_000),
      perMeetingCalls: Number(values['meeting-calls'] ?? 16),
    },
    recent: () => recentMeetings(runsDir, 12),
    emit: (e) => log.emit(e.type, e),
    signal: controller.signal,
    runMeeting: async (agenda, maxCalls) => {
      const base = runFolderName(new Date());
      let id = base;
      for (let n = 2; existsSync(join(runsDir, id)); n++) id = `${base}-${n}`;
      const r = await runMeeting({
        agenda,
        chair: makeParticipant('chair', chairSpec, opts),
        debaters: debaterSpecs.map((s, i) => makeParticipant(`debater-${i + 1}`, s, opts)),
        maxRounds: rounds,
        minRounds,
        maxCalls,
        rolesDir,
        outDir: join(runsDir, id),
        signal: controller.signal,
      });
      return { id, calls: r.calls, adopted: r.verdict.adopted };
    },
  });
  console.log(`기록: ${logDir}`);
  process.exit(result.reason === 'aborted' ? 130 : 0);
}

main().catch((e) => {
  console.error(`자율 모드 실패: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
