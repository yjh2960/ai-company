// 회사 설정(첫 실행 가이드 결과): 연결된 AI 확인, 메인 AI의 직원 배치 제안, 저장. Electron에 의존하지 않는다.
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { listCodexModels } from '../../../../packages/engine/src/adapters/codexModels.ts';
import { detectCodexSandbox } from '../../../../packages/engine/src/adapters/codexSandbox.ts';
import { nodeCommand, resolveGeminiEntry } from '../../../../packages/engine/src/adapters/gemini.ts';
import { LOCAL_SERVERS, listLocalModels } from '../../../../packages/engine/src/adapters/local.ts';
import { knownModel, MODEL_CATALOG, proposeOrg, ROLES, type Available, type Company, type Staff } from '../../../../packages/engine/src/org.ts';
import { makeAdapter } from '../../../../packages/engine/src/participants.ts';
import { runProcess } from '../../../../packages/engine/src/process.ts';
import type { AgentAdapter } from '../../../../packages/engine/src/types.ts';
import { validateCompanyShape, validateProjectFolder } from '../shared/companyRules.ts';
import type { AgentStatus, OrgProposal, ProposeRequest } from '../shared/types.ts';

/** 이 PC에서 각 AI 도구를 실행할 수 있는지 확인한다 (버전만 물어봄, AI 호출 없음) */
/** Windows에서 Codex 읽기 전용 샌드박스는 "Secondary Logon" 서비스가 있어야 명령을 실행한다 (꺼져 있으면 파일을 하나도 못 읽는다) */
export const CODEX_SECLOGON_WARNING = 'Codex가 프로젝트 파일을 읽지 못합니다: Windows "Secondary Logon" 서비스가 꺼져 있어 Codex 샌드박스가 명령을 실행하지 못합니다. 켜려면 시스템 설정 변경이라 대표 결재가 필요합니다.';
/** MXC 격리가 없으면 예전 샌드박스로 돈다: 읽기 범위를 좁힐 수 없고 코드 담당도 맡기지 않는다 */
export const CODEX_NO_MXC_WARNING = 'Codex가 받은 폴더 밖의 파일도 읽을 수 있고, 코드를 고치는 일은 맡을 수 없습니다: 이 PC에서 Windows MXC 격리를 쓸 수 없습니다 (Windows 11 24H2·25H2 최신 업데이트 필요).';

export async function detectAgents(run = runProcess, fetchImpl?: typeof fetch, platform: string = process.platform): Promise<AgentStatus[]> {
  const probe = async (kind: string, cmd: string, args: string[]): Promise<AgentStatus> => {
    try {
      const r = await run(cmd, args, { timeoutMs: 30_000 });
      const version = (r.stdout || r.stderr).trim().split(/\r?\n/)[0] ?? '';
      return r.code === 0 ? { kind, ok: true, version, models: MODEL_CATALOG[kind] ?? [] } : { kind, ok: false, error: version || `종료 코드 ${r.code}`, models: [] };
    } catch (e) {
      return { kind, ok: false, error: e instanceof Error ? e.message : String(e), models: [] };
    }
  };
  let gemini: Promise<AgentStatus>;
  try {
    gemini = probe('gemini', nodeCommand(), [resolveGeminiEntry(), '--version']);
  } catch (e) {
    gemini = Promise.resolve({ kind: 'gemini', ok: false, error: e instanceof Error ? e.message : String(e), models: [] });
  }
  // 로컬 AI 서버: 켜져 있으면 설치된 모델 목록을 읽는다
  const local = Object.entries(LOCAL_SERVERS).map(async ([kind, s]): Promise<AgentStatus> => {
    try {
      const models = await listLocalModels(kind, { fetchImpl });
      return models.length
        ? { kind, ok: true, version: `로컬 서버 · 모델 ${models.length}개`, models, local: true }
        : { kind, ok: false, error: '서버는 켜져 있지만 설치된 모델이 없음', models: [], local: true };
    } catch {
      return { kind, ok: false, error: `${s.label}가 실행 중이 아님 (${s.baseUrl})`, models: [], local: true };
    }
  });
  const codexWarning = async (): Promise<string | undefined> => {
    if (platform !== 'win32') return undefined;
    // MXC 격리가 되면 받은 폴더만 읽고 코드 담당도 맡는다 (Secondary Logon과 상관없음)
    if ((await detectCodexSandbox({ run, platform })) === 'mxc') return undefined;
    try {
      // 설정을 읽기만 한다 (바꾸지 않음)
      const r = await run('sc', ['qc', 'seclogon'], { timeoutMs: 10_000 });
      return /START_TYPE\s*:\s*\d+\s+DISABLED/i.test(r.stdout) ? CODEX_SECLOGON_WARNING : CODEX_NO_MXC_WARNING;
    } catch {
      return CODEX_NO_MXC_WARNING;
    }
  };
  const codex = probe('codex', 'codex', ['--version']).then(async (s) => {
    if (!s.ok) return s;
    // 쓸 수 있는 모델은 구독에 따라 바뀌어 Codex에게 직접 묻는다 (못 물으면 고정 목록)
    const [models, warning] = await Promise.all([listCodexModels(run), codexWarning()]);
    return { ...s, ...(models ? { models } : {}), ...(warning ? { warning } : {}) };
  });
  return Promise.all([probe('claude', 'claude', ['--version']), codex, gemini, ...local]);
}

export async function loadCompany(file: string): Promise<Company | null> {
  if (!existsSync(file)) return null;
  try {
    const c = JSON.parse(await readFile(file, 'utf8')) as Company;
    validateCompany(c);
    return c;
  } catch {
    return null;
  }
}

export function validateCompany(c: Company): void {
  validateCompanyShape(c);
  // 직책·모델은 엔진 목록으로 확인한다 (화면 미리보기는 모양만 본다)
  for (const s of c.staff) {
    if (!ROLES.includes(s.role)) throw new Error(`알 수 없는 직책: ${s.role}`);
    if (!knownModel(s.kind, s.model)) throw new Error(`쓸 수 없는 모델: ${s.kind}:${s.model}`);
  }
}

export async function saveCompany(file: string, c: Company): Promise<void> {
  validateCompany(c);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(c, null, 2), 'utf8');
}

/** 메인 AI(의장으로 고른 AI)에게 직원 배치를 맡긴다 */
export async function proposeCompany(
  req: ProposeRequest,
  available: Available,
  makeMain: (spec: string) => AgentAdapter = (spec) => makeAdapter(spec, { cwd: req.project, timeoutMs: 300_000, readFiles: false }),
): Promise<OrgProposal> {
  if (!req.work.trim()) throw new Error('맡길 일을 입력하세요');
  validateProjectFolder(req.project);
  if (!available[req.chair.kind]?.includes(req.chair.model)) throw new Error(`메인 AI(${req.chair.kind})가 연결되어 있지 않습니다`);
  const main = makeMain(`${req.chair.kind}:${req.chair.model}`);
  const r = await proposeOrg(main, req.work.trim(), req.chair, available);
  return { staff: r.staff, summary: r.summary, fixes: r.fixes };
}

/** 회의 기본 참석자: 회의에 참석하는 직원 (의장 제외) */
export const meetingDebaters = (staff: Staff[]) => staff.filter((s) => s.role !== 'chair' && s.inMeetings);
