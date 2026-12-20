import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { MeetingEvent } from './eventlog.ts';
import { runMeeting } from './meeting.ts';
import { DEFAULT_CHAIR, DEFAULT_DEBATERS, makeParticipant, runFolderName } from './participants.ts';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

const USAGE = `사용법:
  npm run meeting -- --topic "안건" [옵션]

옵션:
  --topic <글>         안건 (필수)
  --constraint <글>    대표가 정한 제약 (여러 번 가능)
  --debater <종류:모델> 토론자 (여러 번 가능, 기본: claude:sonnet, codex:gpt-6-luna, gemini:default)
  --chair <종류:모델>   의장 (기본: claude:opus)
  --rounds <수>        최대 라운드 (기본 3)
  --min-rounds <수>    합의돼도 이 라운드까지는 반박 (기본 1)
  --max-calls <수>     AI 호출 수 상한 (기본 20)
  --project <폴더>     AI가 근거로 읽는 프로젝트 폴더 (기본: 현재 폴더)
  --no-files           토론자의 프로젝트 파일 읽기를 끔 (기본: 읽기 전용 허용)
  --out <폴더>         기록 저장 위치 (기본: <저장소>/runs)
  --timeout <초>       AI 응답 한 번의 제한 시간 (기본 600)

종류: claude, codex, gemini (gemini:default 는 CLI 기본 모델)`;

function printer(names: Map<string, string>) {
  return (e: MeetingEvent) => {
    const who = (id: unknown) => names.get(String(id)) ?? String(id);
    switch (e.type) {
      case 'meeting.started':
        console.log('회의 시작');
        break;
      case 'round.started':
        console.log(`\n── ${e.round}라운드 ${e.round === 1 ? '(독립 답변)' : '(반박·보완)'}`);
        break;
      case 'statement': {
        const data = e.data as { position?: string } | null;
        console.log(`  ${who(e.participantId)} [${e.label}안] ${data?.position ?? '(형식 오류 — 원문 기록됨)'}`);
        break;
      }
      case 'agent.failed':
        console.log(`  ⚠ ${who(e.participantId)} 발언 실패: ${e.error}`);
        break;
      case 'agent.denied_read':
        console.log(`  🔒 ${who(e.participantId)} 비밀 파일 읽기 차단: ${(e.files as string[]).join(', ')}`);
        break;
      case 'agent.bad_json':
        console.log(`  ⚠ ${who(e.participantId)} 응답 형식 오류 (${e.purpose})`);
        break;
      case 'board': {
        const b = e.board as { consensus?: boolean; next_question?: string };
        console.log(`  의장 상태판 갱신 — ${b.consensus ? '합의됨' : `쟁점 남음. 다음 질문: ${b.next_question ?? '-'}`}`);
        break;
      }
      case 'meeting.consensus_deferred':
        console.log(`  (합의 판단이 나왔지만 최소 ${e.minRounds}라운드까지 반박을 이어갑니다)`);
        break;
      case 'meeting.consensus':
        console.log(`\n합의로 ${e.round}라운드에서 조기 종료`);
        break;
      case 'meeting.budget_stop':
        console.log(`\n회의 예산이 부족해 ${e.round}라운드 전에 종료`);
        break;
      case 'verdict': {
        const v = e.verdict as { adopted?: string; conclusion?: string };
        console.log(`\n의장 판정 — 채택: ${v.adopted ?? '-'}\n${v.conclusion ?? ''}`);
        break;
      }
    }
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      topic: { type: 'string' },
      constraint: { type: 'string', multiple: true },
      debater: { type: 'string', multiple: true },
      chair: { type: 'string' },
      rounds: { type: 'string' },
      'min-rounds': { type: 'string' },
      'max-calls': { type: 'string' },
      project: { type: 'string' },
      out: { type: 'string' },
      timeout: { type: 'string' },
      'no-files': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help || !values.topic) {
    console.log(USAGE);
    process.exit(values.help ? 0 : 1);
  }

  const cwd = resolve(values.project ?? process.cwd());
  const timeoutMs = Number(values.timeout ?? 600) * 1000;
  const readFiles = !values['no-files'];
  const debaterSpecs = values.debater?.length ? values.debater : DEFAULT_DEBATERS;
  const opts = { cwd, timeoutMs, readFiles };
  const debaters = debaterSpecs.map((s, i) => makeParticipant(`debater-${i + 1}`, s, opts));
  // 의장도 읽기 전용: 토론자가 인용한 근거를 판정 전에 직접 대조한다 (작성자는 여전히 익명)
  const chair = makeParticipant('chair', values.chair ?? DEFAULT_CHAIR, opts);
  const outDir = resolve(values.out ?? join(REPO_ROOT, 'runs'), runFolderName(new Date()));

  const names = new Map([...debaters, chair].map((p) => [p.id, p.name]));
  const controller = new AbortController();
  process.once('SIGINT', () => {
    console.log('\n중단 요청 — 실행 중인 AI를 종료합니다');
    controller.abort();
  });

  console.log(`안건: ${values.topic}`);
  console.log(`의장: ${chair.name} / 토론자: ${debaters.map((d) => d.name).join(', ')}`);

  const result = await runMeeting({
    agenda: { topic: values.topic, constraints: values.constraint ?? [], readableDir: readFiles ? cwd : undefined },
    chair,
    debaters,
    maxRounds: Number(values.rounds ?? 3),
    minRounds: Number(values['min-rounds'] ?? 1),
    maxCalls: Number(values['max-calls'] ?? 20),
    rolesDir: join(REPO_ROOT, 'org', 'roles'),
    outDir,
    signal: controller.signal,
    onEvent: printer(names),
  });

  console.log(`\n결정 문서: ${result.decisionFile}`);
  console.log(`라운드 ${result.rounds}회, AI 호출 ${result.calls}회`);
}

main().catch((e) => {
  console.error(`\n회의 실패: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
