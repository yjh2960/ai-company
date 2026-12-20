import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { MockAdapter } from '../../../packages/engine/src/adapters/mock.ts';
import type { RunResult } from '../../../packages/engine/src/process.ts';
import { CODEX_NO_MXC_WARNING, CODEX_SECLOGON_WARNING, detectAgents, loadCompany, meetingDebaters, proposeCompany, saveCompany, validateCompany } from '../src/main/company.ts';
import type { Company } from '../src/shared/types.ts';

const company = (o: Partial<Company> = {}): Company => ({
  version: 1,
  work: '할 일 앱 만들기',
  project: tmpdir(),
  createdAt: '2026-12-20T00:00:00.000Z',
  staff: [
    { name: '의장', role: 'chair', kind: 'claude', model: 'opus', inMeetings: false, reason: '' },
    { name: 'Codex', role: 'developer', kind: 'codex', model: 'gpt-6-luna', inMeetings: true, reason: '' },
    { name: 'Gemini', role: 'reviewer', kind: 'gemini', model: 'default', inMeetings: true, reason: '' },
    { name: 'PM', role: 'pm', kind: 'claude', model: 'sonnet', inMeetings: false, reason: '' },
  ],
  ...o,
});

test('연결 확인: 버전이 나오면 연결됨, 실패하면 사유와 함께 연결 안 됨', async () => {
  const fake = async (cmd: string): Promise<RunResult> => {
    if (cmd === 'codex') throw new Error('spawn codex ENOENT');
    return { code: 0, stdout: `${cmd} 1.0.0\n`, stderr: '' };
  };
  const noLocal = (async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch;
  const r = await detectAgents(fake as never, noLocal);
  const ollama = r.find((a) => a.kind === 'ollama')!;
  assert.equal(ollama.ok, false);
  assert.equal(ollama.local, true);
  assert.match(ollama.error!, /실행 중이 아님/);
  const claude = r.find((a) => a.kind === 'claude')!;
  assert.equal(claude.ok, true);
  assert.equal(claude.version, 'claude 1.0.0');
  assert.deepEqual(claude.models, ['opus', 'sonnet', 'haiku']);
  const codex = r.find((a) => a.kind === 'codex')!;
  assert.equal(codex.ok, false);
  assert.match(codex.error!, /ENOENT/);
});

test('회사 설정 저장·읽기, 회의 기본 참석자는 의장을 뺀 회의 참석 직원', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'company-')), 'sub', 'company.json');
  assert.equal(await loadCompany(file), null, '처음에는 없음 → 첫 실행 가이드');
  await saveCompany(file, company());
  const loaded = await loadCompany(file);
  assert.equal(loaded?.staff.length, 4);
  assert.deepEqual(meetingDebaters(loaded!.staff).map((s) => s.name), ['Codex', 'Gemini']);
  assert.match(await readFile(file, 'utf8'), /"work": "할 일 앱 만들기"/);
});

test('회사 설정 검증: 의장 1명, 정원, 없는 모델, 회의 참석 2명 이상', () => {
  assert.doesNotThrow(() => validateCompany(company()));
  const c = company();
  assert.throws(() => validateCompany({ ...c, staff: c.staff.filter((s) => s.role !== 'chair') }), /의장은 1명/);
  assert.throws(() => validateCompany({ ...c, staff: c.staff.map((s) => (s.kind === 'claude' ? { ...s, model: 'gpt-99' } : s)) }), /쓸 수 없는 모델/);
  // Codex 모델은 구독에 따라 바뀌어 새 이름도 저장된다 (쓸 수 없으면 실행 때 Codex가 알려 준다)
  assert.doesNotThrow(() => validateCompany({ ...c, staff: c.staff.map((s) => (s.name === 'Codex' ? { ...s, model: 'gpt-99' } : s)) }));
  assert.throws(() => validateCompany({ ...c, staff: c.staff.map((s) => ({ ...s, inMeetings: false })) }), /2명 이상/);
  const seven = Array.from({ length: 6 }, (_, i) => ({ ...c.staff[1]!, name: `Codex-${i}` }));
  assert.throws(() => validateCompany({ ...c, staff: [c.staff[0]!, ...seven] }), /최대 6명/);
});

test('배치 제안: 고른 메인 AI에게 묻고, 연결 안 된 메인 AI는 거절한다', async () => {
  let askedSpec = '';
  const make = (spec: string) => {
    askedSpec = spec;
    return new MockAdapter(spec, () =>
      JSON.stringify({
        summary: 's',
        staff: [
          { name: 'Codex', role: 'developer', kind: 'codex', model: 'gpt-6-luna', inMeetings: true },
          { name: 'Claude', role: 'reviewer', kind: 'claude', model: 'sonnet', inMeetings: true },
        ],
      }),
    );
  };
  const r = await proposeCompany({ work: '앱', chair: { kind: 'claude', model: 'opus' }, project: tmpdir() }, { claude: ['opus', 'sonnet'], codex: ['gpt-6-luna'] }, make);
  assert.equal(askedSpec, 'claude:opus');
  assert.equal(r.staff[0]!.role, 'chair');
  assert.equal(r.staff.length, 3);
  await assert.rejects(proposeCompany({ work: '앱', chair: { kind: 'gemini', model: 'default' }, project: tmpdir() }, { claude: ['opus', 'sonnet'], codex: ['gpt-6-luna'] }, make), /연결되어 있지 않습니다/);
  await assert.rejects(proposeCompany({ work: '  ', chair: { kind: 'claude', model: 'opus' }, project: tmpdir() }, { claude: ['opus'] }, make), /맡길 일/);
  await assert.rejects(proposeCompany({ work: '돈 벌기', chair: { kind: 'claude', model: 'opus' }, project: 'C:\\' }, { claude: ['opus'] }, make), /드라이브 전체/, '첫 실행 가이드에서 드라이브 전체는 못 고른다');
});

test('로컬 AI 직원은 서버가 꺼져 있어도 저장된 설정이 유효하다 (모델 이름 형식만 검사)', () => {
  const c = company();
  const withLocal = { ...c, staff: [...c.staff.slice(0, 3), { name: 'Ollama', role: 'reviewer' as const, kind: 'ollama', model: 'qwen3:14b', inMeetings: true, reason: '' }] };
  assert.doesNotThrow(() => validateCompany(withLocal));
  assert.throws(() => validateCompany({ ...withLocal, staff: withLocal.staff.map((s) => (s.kind === 'ollama' ? { ...s, model: 'a b' } : s)) }), /쓸 수 없는 모델/);
});

test('회사 검증: 직원 이름이 겹치거나 비면 안 되고, 회의 규칙은 범위 안이어야 한다', () => {
  const c = company();
  assert.throws(() => validateCompany({ ...c, staff: c.staff.map((s, i) => (i === 1 ? { ...s, name: c.staff[2]!.name } : s)) }), /이름이 겹칩니다/);
  assert.throws(() => validateCompany({ ...c, staff: c.staff.map((s, i) => (i === 1 ? { ...s, name: '  ' } : s)) }), /1~30자/);
  assert.doesNotThrow(() => validateCompany({ ...c, rules: { maxRounds: 4, minRounds: 2, maxCalls: 30 } }));
  assert.throws(() => validateCompany({ ...c, rules: { maxRounds: 7, minRounds: 1, maxCalls: 30 } }), /1~6/);
  assert.throws(() => validateCompany({ ...c, rules: { maxRounds: 2, minRounds: 3, maxCalls: 30 } }), /최소 라운드/);
  assert.throws(() => validateCompany({ ...c, rules: { maxRounds: 2, minRounds: 1, maxCalls: 3 } }), /회의 예산/);
});

test('연결 확인: Windows에서 MXC 격리가 없으면 Codex 경고 (Secondary Logon이 꺼져 있으면 "파일을 못 읽음", 켜져 있으면 "밖도 읽음·코드 담당 불가"), 설정은 읽기만', async () => {
  const calls: string[] = [];
  const fake = (seclogon: string, mxc = false) => async (cmd: string, args: string[]): Promise<RunResult> => {
    calls.push([cmd, ...args].join(' '));
    if (cmd === 'sc') return { code: 0, stdout: seclogon, stderr: '' };
    if (cmd === 'codex' && args.includes('sandbox')) return { code: mxc ? 0 : 1, stdout: mxc ? 'MXC_OK\r\n' : '', stderr: '' };
    return { code: 0, stdout: `${cmd} 1.0.0\n`, stderr: '' };
  };
  const noLocal = (async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch;
  const off = await detectAgents(fake('SERVICE_NAME: seclogon\n        START_TYPE         : 4   DISABLED\n') as never, noLocal, 'win32');
  assert.equal(off.find((a) => a.kind === 'codex')!.warning, CODEX_SECLOGON_WARNING);
  assert.equal(off.find((a) => a.kind === 'codex')!.ok, true, '연결은 된 상태로 둔다');
  assert.ok(calls.includes('sc qc seclogon'), '설정 조회(qc)만 하고 바꾸지 않는다');
  assert.ok(!calls.some((c) => /sc (config|start)/.test(c)));
  const on = await detectAgents(fake('        START_TYPE         : 3   DEMAND_START\n') as never, noLocal, 'win32');
  assert.equal(on.find((a) => a.kind === 'codex')!.warning, CODEX_NO_MXC_WARNING);
  const mxc = await detectAgents(fake('START_TYPE : 4 DISABLED', true) as never, noLocal, 'win32');
  assert.equal(mxc.find((a) => a.kind === 'codex')!.warning, undefined, 'MXC 격리가 되면 경고 없음 (Secondary Logon과 상관없음)');
  const mac = await detectAgents(fake('START_TYPE : 4 DISABLED') as never, noLocal, 'darwin');
  assert.equal(mac.find((a) => a.kind === 'codex')!.warning, undefined, 'Windows에서만 본다');
});

test('연결 확인: Codex 모델은 Codex에게 직접 묻고(구독에 따라 바뀜), 못 읽으면 고정 목록을 쓴다', async () => {
  const listed = JSON.stringify({ models: [{ slug: 'gpt-7-nova', visibility: 'list', priority: 1 }, { slug: 'gpt-6-luna', visibility: 'list', priority: 2 }, { slug: 'gpt-old', visibility: 'list', priority: 3, upgrade: { model: 'gpt-7-nova' } }] });
  const fake = (models: string | null) => async (cmd: string, args: string[]): Promise<RunResult> => {
    if (cmd === 'codex' && args[0] === 'debug') return models === null ? { code: 1, stdout: '', stderr: 'unknown' } : { code: 0, stdout: models, stderr: '' };
    return { code: 0, stdout: `${cmd} 1.0.0\n`, stderr: '' };
  };
  const noLocal = (async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch;
  const asked = await detectAgents(fake(listed) as never, noLocal, 'darwin');
  assert.deepEqual(asked.find((a) => a.kind === 'codex')!.models, ['gpt-7-nova', 'gpt-6-luna'], '곧 사용이 끝나는 모델은 뺀다');
  const fallback = await detectAgents(fake(null) as never, noLocal, 'darwin');
  assert.ok(fallback.find((a) => a.kind === 'codex')!.models.includes('gpt-6.3-astra'), '못 물으면 고정 목록');
});
