import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarize } from '../src/shared/summary.ts';

test('요약 먼저: 맨 앞 "## 요약" 제목 아래를 다음 제목 전까지 떼어 낸다', () => {
  const r = summarize('\n## 요약\n- 크몽 평균 5만 원\n- 3곳 확인\n\n## 자세히\n긴 근거…\n- 출처 1');
  assert.equal(r.summary, '- 크몽 평균 5만 원\n- 3곳 확인');
  assert.equal(r.more, true);
});

test('요약 먼저: "요약: …" 한 줄로 시작해도, 요약만 있으면 전문 보기가 필요 없다', () => {
  assert.deepEqual(summarize('**요약:** 결론은 A안\n근거는 비용\n\n나머지'), { summary: '결론은 A안\n근거는 비용', more: true });
  assert.deepEqual(summarize('## 요약\n- 끝'), { summary: '- 끝', more: false });
});

test('요약이 없으면(예전 기록·지시를 안 따른 AI) 글이 있는 앞 3줄을 보여 준다', () => {
  assert.deepEqual(summarize('# 결과\n\n첫째\n둘째\n셋째'), { summary: '# 결과\n첫째\n둘째', more: true });
  assert.deepEqual(summarize('짧은 답'), { summary: '짧은 답', more: false });
  assert.deepEqual(summarize('## 요약\n\n## 자세히\n본문'), { summary: '## 요약\n## 자세히\n본문', more: false }, '요약 칸이 비었으면 앞부분으로');
  assert.deepEqual(summarize('  \n'), { summary: '', more: false });
});
