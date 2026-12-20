import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { MockAdapter } from '../src/adapters/mock.ts';
import { codeCommitMessage, codePrompt, parsePlan, parseReviews, runDelegation, workPrompt } from '../src/delegate.ts';
import { MeetingControl } from '../src/meeting.ts';
import type { AskRequest, Participant } from '../src/types.ts';

const ROLES = fileURLToPath(new URL('../../../org/roles', import.meta.url));
const person = (id: string, name: string, respond: (r: AskRequest, n: number) => string | Promise<string>) => {
  const adapter = new MockAdapter('mock', respond);
  return { participant: { id, name, adapter } satisfies Participant, adapter };
};

/** 메인: 계획 → 검토(1번째: worker-2 다시, 2번째: 통과) → 최종 보고 */
function mainMock(reviewRounds: ('accept' | 'revise')[][] = [['accept', 'revise'], ['accept']]) {
  let review = 0;
  return person('main', '메인', (r) => {
    if (r.prompt.includes('직원들에게 나눠 지시하세요'))
      return JSON.stringify({ goal: '문구 점검표', assignments: [{ to: 'worker-1', instruction: '화면 문구 조사' }, { to: 'worker-2', instruction: '오류 문구 조사', deliverable: '표' }], acceptance: ['파일·줄 근거가 있다'] });
    if (r.prompt.includes('결과를 검토하세요')) {
      const verdicts = reviewRounds[review++] ?? [];
      const ids = [...r.prompt.matchAll(/<(worker-\d) · /g)].map((m) => m[1]!);
      return JSON.stringify({ reviews: ids.map((to, i) => ({ to, verdict: verdicts[i] ?? 'accept', feedback: verdicts[i] === 'revise' ? '줄 번호를 넣어 다시 고쳐' : '좋음' })) });
    }
    return JSON.stringify({ summary: '점검표를 만들었습니다', result: '| 화면 | 문구 |', open_issues: [], owner_actions: ['문구 고치기 업무 배정'] });
  });
}

test('맡기기: 메인이 나눠 지시 → 직원 결과 → 메인 검토 → 틀린 것만 다시 고치게 → 최종 보고와 결정 문서', async () => {
  const main = mainMock();
  const w1 = person('worker-1', 'Claude', () => '결과1 (App.tsx:10)');
  const w2 = person('worker-2', 'Gemini', (_r, n) => (n === 1 ? '결과2 근거 없음' : '결과2 고침 (ui.tsx:40)'));
  const outDir = join(await mkdtemp(join(tmpdir(), 'task-')), 'run');
  const events: string[] = [];
  const r = await runDelegation({
    task: '화면 문구 점검',
    constraints: ['읽기만'],
    readableDir: 'C:\\proj',
    main: main.participant,
    workers: [{ participant: w1.participant, role: 'developer' }, { participant: w2.participant, role: 'reviewer' }],
    rolesDir: ROLES,
    outDir,
    onEvent: (e) => events.push(e.type),
  });
  assert.equal(r.rounds, 2);
  assert.deepEqual(r.unresolved, []);
  assert.equal(w1.adapter.calls.length, 1, '통과한 직원은 다시 일하지 않는다');
  assert.equal(w2.adapter.calls.length, 2, '다시 고치라는 직원만 다시 일한다');
  assert.match(w2.adapter.calls[1]!.prompt, /메인의 수정 지시: 줄 번호를 넣어 다시 고쳐/);
  assert.match(w2.adapter.calls[1]!.prompt, /결과2 근거 없음/, '지난 결과를 함께 돌려준다');
  assert.match(main.adapter.calls[1]!.prompt, /결과1 \(App\.tsx:10\)/, '메인은 직원 결과를 받아 검토한다');
  assert.ok(!main.adapter.calls[2]!.prompt.includes('결과1'), '두 번째 검토는 다시 낸 결과만');
  assert.deepEqual(events.filter((t) => t.startsWith('task.') || t === 'round.started'), ['task.plan', 'round.started', 'task.result', 'task.result', 'task.review', 'round.started', 'task.result', 'task.review']);
  assert.equal(events.at(-1), 'meeting.ended');
  const doc = await readFile(r.decisionFile, 'utf8');
  assert.match(doc, /상태: \*\*대표 결재 대기\*\*/);
  assert.match(doc, /## 대표가 할 일[^\n]*\n- 문구 고치기 업무 배정/);
  assert.match(doc, /### Gemini — 통과\n결과2 고침/);
  const lines = (await readFile(join(outDir, 'events.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.find((e) => e.type === 'verdict').verdict.todo_draft, ['문구 고치기 업무 배정'], '결재 승인 때 업무 보드로 가는 할 일');
  assert.equal(lines.find((e) => e.type === 'meeting.started').agenda.mode, 'task');
});

test('고칠 기회를 다 써도 통과 못 하면 미해결로 보고한다', async () => {
  const main = mainMock([['accept', 'revise'], ['revise'], ['revise']]);
  const w1 = person('worker-1', 'Claude', () => 'ok');
  const w2 = person('worker-2', 'Gemini', () => '계속 부족함');
  const r = await runDelegation({ task: 't', constraints: [], main: main.participant, workers: [{ participant: w1.participant, role: 'developer' }, { participant: w2.participant, role: 'developer' }], maxRevisions: 2, rolesDir: ROLES, outDir: join(await mkdtemp(join(tmpdir(), 'task-')), 'run') });
  assert.equal(r.rounds, 3);
  assert.equal(w2.adapter.calls.length, 3);
  assert.deepEqual(r.unresolved, ['Gemini']);
  assert.ok(r.final.open_issues.some((x) => x.includes('통과하지 못한 직원 결과: Gemini')));
});

test('대표 지시는 다음 검토·보고에 들어가고, 일시정지 중에는 AI를 부르지 않는다', async () => {
  const control = new MeetingControl();
  let releaseWork!: () => void;
  const main = mainMock([['accept', 'accept']]);
  const w1 = person('worker-1', 'Claude', () => new Promise<string>((res) => (releaseWork = () => res('결과'))));
  const w2 = person('worker-2', 'Gemini', () => '결과2');
  const run = runDelegation({ task: 't', constraints: [], main: main.participant, workers: [{ participant: w1.participant, role: 'developer' }, { participant: w2.participant, role: 'developer' }], rolesDir: ROLES, outDir: join(await mkdtemp(join(tmpdir(), 'task-')), 'run'), control });
  while (!releaseWork) await new Promise((r) => setTimeout(r, 5));
  await control.act({ type: 'instruct', text: '표에 화면 이름도 넣어' });
  await control.act({ type: 'pause' });
  releaseWork();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(main.adapter.calls.length, 1, '일시정지 중에는 메인 검토를 부르지 않는다');
  await control.act({ type: 'resume' });
  await run;
  assert.match(main.adapter.calls[1]!.prompt, /대표가 진행 중에 보낸 지시[\s\S]*표에 화면 이름도 넣어/);
  await assert.rejects(control.act({ type: 'add_round' }), /진행 중인/);
});

test('커밋 메시지: 맡긴 일의 첫 줄만, 길면 40자에서 자른다', () => {
  assert.equal(codeCommitMessage('\n  인사말 버그 고치기  \n자세한 설명은 여기', 'Claude', 2), '맡긴 일: 인사말 버그 고치기 (Claude, 2차)');
  assert.equal(codeCommitMessage('가'.repeat(60), 'Gemini', 1), `맡긴 일: ${'가'.repeat(40)}… (Gemini, 1차)`);
});

test('계획·검토 읽기: 없는 직원·중복 지시는 버리고, 메인이 빠뜨린 결과는 다시 보낸다', () => {
  const plan = parsePlan({ goal: 'g', assignments: [{ to: 'worker-1', instruction: 'a' }, { to: 'worker-1', instruction: 'b' }, { to: 'x', instruction: 'c' }], acceptance: ['ok'] }, ['worker-1', 'worker-2']);
  assert.deepEqual(plan.assignments, [{ to: 'worker-1', instruction: 'a' }]);
  assert.throws(() => parsePlan({ assignments: [] }, ['worker-1']), /지시를 내지 못했습니다/);
  const rv = parseReviews({ reviews: [{ to: 'worker-1', verdict: 'accept', feedback: '좋음' }] }, ['worker-1', 'worker-2']);
  assert.equal(rv[1]!.verdict, 'revise');
});

test('코드 맡기기: 코드 담당은 1명, 작업 폴더는 한 번만 만들고, 다시 고칠 때 이어서, 검토는 작업 폴더의 메인이 명령을 돌려서', async () => {
  const calls = { prepare: 0, commit: 0, discard: 0 };
  const messages: string[] = [];
  const coderPrompts: string[] = [];
  const reviewPrompts: string[] = [];
  const main = person('main', '메인', (r) => {
    if (r.prompt.includes('직원들에게 나눠 지시하세요'))
      return JSON.stringify({ goal: '버그 고치기', assignments: [{ to: 'worker-1', kind: 'code', instruction: 'greet 고치기' }, { to: 'worker-2', kind: 'code', instruction: '같이 고치기' }], acceptance: ['npm test 통과'] });
    return JSON.stringify({ summary: '고쳤습니다', result: '빈 이름 처리', open_issues: [], owner_actions: [] });
  });
  let rv = 0;
  const reviewer = new MockAdapter('mock', (r) => {
    reviewPrompts.push(r.prompt);
    rv++;
    return JSON.stringify({ reviews: [{ to: 'worker-1', verdict: rv === 1 ? 'revise' : 'accept', feedback: rv === 1 ? '빈 문자열도 처리해서 다시 고쳐' : '좋음', checks: ['npm test: 통과 3/3'] }, { to: 'worker-2', verdict: 'accept', feedback: 'ok' }] });
  });
  const w1 = person('worker-1', 'Claude', () => 'unused');
  const w2 = person('worker-2', 'Gemini', () => '조사 결과');
  const outDir = join(await mkdtemp(join(tmpdir(), 'task-')), 'run');
  const events: { type: string; [k: string]: unknown }[] = [];
  const r = await runDelegation({
    task: 'greet 버그',
    constraints: [],
    main: main.participant,
    workers: [{ participant: w1.participant, role: 'developer' }, { participant: w2.participant, role: 'reviewer' }],
    rolesDir: ROLES,
    outDir,
    onEvent: (e) => events.push(e),
    code: {
      coders: ['worker-1', 'worker-2'],
      prepare: async () => (calls.prepare++, { dir: 'D:\\wt', branch: 'ai-task/x', base: 'b0' }),
      makeCoder: (id, dir) => ({ id, name: `${id}@${dir}`, adapter: new MockAdapter('mock', (q) => (coderPrompts.push(q.prompt), '## 한 일\n- 고침')) }),
      makeMainReviewer: (dir) => ({ id: 'chair', name: `메인@${dir}`, adapter: reviewer }),
      commit: async (_dir, message) => (messages.push(message), calls.commit++, { files: [{ path: 'greet.ts', added: calls.commit, removed: 0 }], diff: '+ if (!name)', commit: `c${calls.commit}` }),
      discard: async () => void calls.discard++,
    },
  });
  const plan = events.find((e) => e.type === 'task.plan')!.plan as { assignments: { to: string; kind?: string }[] };
  assert.deepEqual(plan.assignments.map((a) => a.kind ?? 'research'), ['code', 'research'], '코드 담당은 1명만');
  assert.equal(calls.prepare, 1, '작업 폴더는 한 번만');
  assert.deepEqual(messages, ['맡긴 일: greet 버그 (Claude, 1차)', '맡긴 일: greet 버그 (Claude, 2차)'], '커밋 메시지는 맡긴 일 제목만');
  assert.equal(coderPrompts.length, 2);
  assert.match(coderPrompts[1]!, /메인의 수정 지시: 빈 문자열도 처리해서 다시 고쳐/);
  assert.match(coderPrompts[1]!, /이어서 고치세요/);
  assert.equal(main.adapter.calls.length, 2, '계획·보고만 원래 메인, 코드 검토는 작업 폴더의 메인');
  assert.match(reviewPrompts[0]!, /테스트·빌드·타입 검사 명령을 직접 돌려/);
  assert.match(reviewPrompts[0]!, /\+ if \(!name\)/, '검토에 바뀐 내용이 들어간다');
  const review = events.find((e) => e.type === 'task.review')!.reviews as { checks?: string[] }[];
  assert.deepEqual(review[0]!.checks, ['npm test: 통과 3/3']);
  const verdict = events.find((e) => e.type === 'verdict')!;
  assert.deepEqual(verdict.work, { dir: 'D:\\wt', branch: 'ai-task/x', base: 'b0', commit: 'c2', files: [{ path: 'greet.ts', added: 2, removed: 0 }] }, '결재 승인 = 이 브랜치 병합');
  assert.equal(r.code!.branch, 'ai-task/x');
  assert.match(await readFile(r.decisionFile, 'utf8'), /## 바뀐 코드 \(승인하면 작업 브랜치 `ai-task\/x`를 병합\)\n- greet\.ts/);
  assert.equal(calls.discard, 0);
});

test('코드 맡기기가 실패하면 작업 폴더를 치운다', async () => {
  let discarded = 0;
  const main = person('main', '메인', (r) => {
    if (r.prompt.includes('직원들에게 나눠 지시하세요')) return JSON.stringify({ goal: 'g', assignments: [{ to: 'worker-1', kind: 'code', instruction: '고쳐' }], acceptance: [] });
    if (r.prompt.includes('결과를 검토하세요')) return JSON.stringify({ reviews: [{ to: 'worker-1', verdict: 'accept', feedback: 'ok' }] });
    throw new Error('보고 실패');
  });
  const w1 = person('worker-1', 'Claude', () => 'x');
  await assert.rejects(
    runDelegation({
      task: 't',
      constraints: [],
      main: main.participant,
      workers: [{ participant: w1.participant, role: 'developer' }],
      rolesDir: ROLES,
      outDir: join(await mkdtemp(join(tmpdir(), 'task-')), 'run'),
      code: {
        coders: ['worker-1'],
        prepare: async () => ({ dir: 'D:\\wt', branch: 'b', base: 'b0' }),
        makeCoder: (id) => ({ id, name: id, adapter: new MockAdapter('mock', () => '고침') }),
        makeMainReviewer: () => main.participant,
        commit: async () => ({ files: [], diff: '', commit: 'c1' }),
        discard: async () => void discarded++,
      },
    }),
    /보고 실패/,
  );
  assert.equal(discarded, 1);
});

test('직원 결과는 맨 앞에 3줄 요약: 대표 화면에 요약만 먼저 보인다', () => {
  const plan = { goal: '가격 조사', assignments: [], acceptance: ['출처 있음'] };
  const a = { to: 'w1', instruction: '경쟁사 가격 3곳' };
  for (const p of [workPrompt('조사', plan, a), workPrompt('조사', plan, a, undefined, { previous: '이전', feedback: '출처 보강' }), codePrompt('고치기', plan, a)]) {
    const at = p.indexOf('## 요약');
    assert.ok(at > 0, '요약 제목을 쓰게 한다');
    assert.match(p.slice(at), /3줄 이내/);
  }
});

test('최종 보고에 메인의 마지막 검토(판정·지적·돌린 명령)를 넘긴다: 보고 단계는 검토 때 확인한 것을 기억하지 못한다', async () => {
  let review = 0;
  const main = person('main', '메인', (r) => {
    if (r.prompt.includes('직원들에게 나눠 지시하세요')) return JSON.stringify({ goal: 'greet 고치기', assignments: [{ to: 'worker-1', instruction: '빈 이름 처리' }], acceptance: ['테스트 통과'] });
    if (r.prompt.includes('결과를 검토하세요'))
      return JSON.stringify({ reviews: [review++ === 0 ? { to: 'worker-1', verdict: 'revise', feedback: '공백만 있는 이름도 처리해' } : { to: 'worker-1', verdict: 'accept', feedback: '빈 이름 모두 hi there', checks: ['npm test: 2개 통과, 실패 0'] }] });
    return JSON.stringify({ summary: '고쳤습니다', result: 'greet 수정', open_issues: [], owner_actions: [] });
  });
  const w1 = person('worker-1', 'Codex', (_r, n) => (n === 1 ? '첫 결과' : '## 요약\n- 고침. 테스트는 실행하지 않았습니다.'));
  await runDelegation({ task: 'greet 고치기', constraints: [], main: main.participant, workers: [{ participant: w1.participant, role: 'developer' }], maxRevisions: 1, rolesDir: ROLES, outDir: join(await mkdtemp(join(tmpdir(), 'task-')), 'run') });
  const final = main.adapter.calls.at(-1)!.prompt;
  assert.match(final, /<\/worker-1>\n메인 검토\(마지막\): 통과 — 빈 이름 모두 hi there\n메인이 돌려 본 명령과 결과:\n- npm test: 2개 통과, 실패 0/, '직원 글 밖에, 메인이 확인한 것으로 붙인다');
  assert.ok(!final.includes('공백만 있는 이름도 처리해'), '지난 검토가 아니라 마지막 검토만');
  assert.match(final, /직원 보고와 다르면 메인 검토를 따르세요/);
});
