import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MockAdapter } from '../src/adapters/mock.ts';
import { combine, companyAnswerText, compareReport, compareTask, parseJudgement, type Judgement } from '../src/compare.ts';
import type { MeetingResult } from '../src/meeting.ts';

const scores = (n: number) => ({ 정확성: n, 근거: n, '실행 가능성': n, '위험 인식': n, 구체성: n });
const j = (winner: Judgement['winner'], x: number, y: number): Judgement => ({ winner, scores: { X: scores(x), Y: scores(y) }, reason: 'r' });

test('두 번 채점 합치기: 둘 다 같은 쪽이면 그쪽, 엇갈리면 무승부, 점수는 평균', () => {
  // 첫째 X=단독, 둘째 X=회의
  assert.deepEqual(combine(j('Y', 6, 8), j('X', 8, 6)), { outcome: 'company', soloScore: 30, companyScore: 40 });
  assert.equal(combine(j('X', 8, 6), j('Y', 6, 8)).outcome, 'solo');
  assert.equal(combine(j('X', 8, 6), j('X', 8, 6)).outcome, 'tie', '순서만 바꿨는데 늘 X를 고르면 순서 치우침 → 무승부');
  assert.equal(combine(j('tie', 7, 7), j('X', 8, 6)).outcome, 'tie');
  assert.equal(combine(undefined, undefined).outcome, 'error');
});

test('심판 응답 읽기: 점수는 0~10으로 자르고, 형식이 틀리면 실패', () => {
  const r = parseJudgement('```json\n{"scores":{"X":{"정확성":12,"근거":5},"Y":{"정확성":3}},"winner":"Y","reason":"근거가 낫다"}\n```');
  assert.equal(r.winner, 'Y');
  assert.equal(r.scores.X['정확성'], 10);
  assert.equal(r.scores.X['구체성'], 0, '빠진 기준은 0점');
  assert.throws(() => parseJudgement('{"winner":"Z","scores":{}}'), /형식/);
});

test('과제 하나 비교: 단독·회의 답을 이름을 지운 채 심판에게 X·Y 순서를 바꿔 두 번 보이고 결과를 합친다', async () => {
  const solo = new MockAdapter('m', () => '## 결론\nClaude가 보기엔 A로 갑니다');
  const judgeCalls: string[] = [];
  // 심판은 늘 회의 답(“회의 결론”이 든 쪽)을 고른다
  const judge = new MockAdapter('m', (req) => {
    judgeCalls.push(req.prompt);
    const x = req.prompt.split('<답 X>')[1]!.split('</답 X>')[0]!;
    const companyIsX = x.includes('회의 결론');
    return JSON.stringify({ scores: { X: scores(companyIsX ? 9 : 5), Y: scores(companyIsX ? 5 : 9) }, winner: companyIsX ? 'X' : 'Y', reason: '할 일이 구체적' });
  });
  const runCompany = async () => ({ verdict: { conclusion: '회의 결론: B로 갑니다', todo_draft: ['B 시작'], strongest_dissent: 'A가 싸다' }, calls: 7 }) as unknown as MeetingResult;
  const r = await compareTask({ id: 't1', topic: '무엇을 할까' }, { solo, judge, runCompany });
  assert.equal(r.outcome, 'company');
  assert.equal(r.companyScore, 45);
  assert.equal(r.soloScore, 25);
  assert.equal(r.company.calls, 7);
  assert.equal(r.solo.calls, 1);
  assert.equal(judgeCalls.length, 2);
  assert.ok(!judgeCalls.some((p) => /Claude/.test(p)), '심판에게는 AI 이름이 보이지 않는다');
  assert.ok(judgeCalls[0]!.indexOf('[이름 삭제]가 보기엔') < judgeCalls[0]!.indexOf('<답 Y>'), '첫째는 X=단독');
  assert.ok(judgeCalls[1]!.indexOf('회의 결론') < judgeCalls[1]!.indexOf('<답 Y>'), '둘째는 X=회의');
});

test('한쪽이 실패하면 채점하지 않고 실패로 남긴다', async () => {
  const solo = new MockAdapter('m', () => {
    throw new Error('연결 끊김');
  });
  const judge = new MockAdapter('m', () => '{}');
  const r = await compareTask({ id: 't2', topic: '?' }, { solo, judge, runCompany: async () => ({ verdict: {}, calls: 3 }) as unknown as MeetingResult });
  assert.equal(r.outcome, 'error');
  assert.equal(judge.calls.length, 0);
});

test('보고서: 승패·평균·호출 수, 과제가 5개 미만이면 판단을 미룬다', () => {
  const base = { solo: { text: '', calls: 1, ms: 1000 }, company: { text: '', calls: 8, ms: 60000 }, judgements: [j('Y', 5, 9), j('X', 9, 5)] };
  const md = compareReport(
    [
      { task: { id: 'a', topic: '안건 A' }, ...base, outcome: 'company', soloScore: 25, companyScore: 45 },
      { task: { id: 'b', topic: '안건 B' }, ...base, outcome: 'tie', soloScore: 35, companyScore: 35 },
    ],
    { solo: 'claude:sonnet', judge: 'gemini:default', company: '의장 + 3명', at: new Date(2026, 11, 20, 10, 0) },
  );
  assert.match(md, /회의 승 1 · 단독 승 0 · 무승부 1/);
  assert.match(md, /평균 점수: 단독 30 · 회의 40 \(차이 \+10\)/);
  assert.match(md, /AI 호출: 단독 2회 · 회의 16회/);
  assert.match(md, /판단하기 이릅니다/);
});

test('회의 답은 혼자서도 읽히게: 결론에 나오는 "A안"이 무엇인지와 의장이 대조한 근거를 함께 보인다', () => {
  const text = companyAnswerText({
    verdict: { conclusion: 'A안을 채택합니다', adopted: 'A', options: [{ id: 'A', summary: 'worktree' }, { id: 'B', summary: '폴더 복사' }], verified: ['PLAN.md:197 업무 실행 단계'], strongest_dissent: 'B가 단순하다', todo_draft: ['worktree 만들기'] },
  });
  assert.match(text, /## 검토한 안\n- A안 \(채택\): worktree\n- B안: 폴더 복사/);
  assert.match(text, /## 근거\n- PLAN\.md:197/);
  assert.match(text, /## 할 일\n- worktree 만들기/);
});
