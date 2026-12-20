import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { MockAdapter } from '../../../packages/engine/src/adapters/mock.ts';
import { docPath, listDocs, readDoc, usageSummary } from '../src/main/docs.ts';
import { MeetingRunner } from '../src/main/meetings.ts';
import { outline, parseMarkdown, snippet } from '../src/shared/markdown.ts';
import type { MeetingEvent } from '../src/shared/types.ts';
import { meetingUsage, stageOf, summarizeUsage } from '../src/shared/usage.ts';

const ROLES = fileURLToPath(new URL('../../../org/roles', import.meta.url));
const sample = JSON.parse(readFileSync(new URL('../src/renderer/fixtures/sample-meeting.json', import.meta.url), 'utf8')) as MeetingEvent[];

test('사용량: 회의 기록의 호출을 AI별로 모으고 단계·출력 토큰·API 환산을 센다', () => {
  const rows = meetingUsage(sample);
  const calls = sample.filter((e) => e.type === 'agent.call').length;
  assert.equal(rows.reduce((n, r) => n + r.calls, 0), calls);
  const chair = rows.find((r) => r.seats.includes('의장'))!;
  assert.equal(chair.key, 'claude:opus');
  assert.ok((chair.stages['상태판'] ?? 0) >= 1 && chair.stages['판정'] === 1);
  const sum = summarizeUsage([rows, rows]);
  assert.equal(sum.calls, calls * 2);
  assert.equal(sum.meetings, 2);
  assert.ok(sum.outputTokens > 0);
  assert.deepEqual([stageOf('round2'), stageOf('board1'), stageOf('verdict'), stageOf('round1:retry'), stageOf('owner_question')], ['발언', '상태판', '판정', '재요청', '대표 질문']);
});

test('마크다운: 제목·목록·표·굵게·코드만 해석하고, HTML 주석은 빼며, 태그는 글자 그대로 둔다', () => {
  const md = '# 제목\n\n상태: **승인**\n\n- 하나 `code`\n  이어지는 줄\n- 둘\n\n| 안 | 점수 |\n|---|---:|\n| A | 38 |\n\n<!-- 숨김 -->\n<script>x</script>\n---';
  const b = parseMarkdown(md);
  assert.deepEqual(b.map((x) => x.k), ['h', 'p', 'ul', 'table', 'p', 'hr']);
  assert.deepEqual(b[1], { k: 'p', text: [{ t: 'text', v: '상태: ' }, { t: 'bold', v: '승인' }] });
  const ul = b[2] as { k: 'ul'; items: { t: string; v: string }[][] };
  assert.equal(ul.items.length, 2);
  assert.equal(ul.items[0]!.map((x) => x.v).join(''), '하나 code 이어지는 줄');
  assert.equal((b[3] as { rows: unknown[] }).rows.length, 1);
  assert.equal((b[4] as { text: { v: string }[] }).text[0]!.v, '<script>x</script>', '태그는 실행되지 않고 글자로 보인다');
  assert.equal(snippet('가나다 어댑터 구현 라마바', '어댑터', 3), '…나다 어댑터 구현…');
});

test('보고서함: 결정 문서·자율 모드 기록·작업 보고서를 최근 순으로 모으고, 본문까지 검색하며, 폴더 밖 경로는 막는다', async () => {
  const root = await mkdtemp(join(tmpdir(), 'docs-'));
  const runsDir = join(root, 'runs');
  const reportsDir = join(root, 'reports');
  await mkdir(reportsDir, { recursive: true });
  const runner = new MeetingRunner({
    runsDir,
    rolesDir: ROLES,
    participant: (id, spec) => ({
      id,
      name: spec,
      adapter: new MockAdapter(spec.slice(spec.indexOf(':') + 1), (req) => {
        if (req.prompt.includes('"type":"state_board"')) return JSON.stringify({ type: 'state_board', consensus: true });
        if (req.prompt.includes('"type":"verdict"')) return JSON.stringify({ type: 'verdict', adopted: 'A', conclusion: 'JSONL 유지가 결론입니다' });
        return JSON.stringify({ type: 'proposal', position: `${id} 안` });
      }),
    }),
  });
  const { id } = await runner.start({ topic: '저장 방식', constraints: [], debaters: ['mock:a', 'mock:b'], chair: 'mock:chair', maxRounds: 1, minRounds: 1, maxCalls: 10, project: tmpdir(), readFiles: false }, () => {});
  await runner.settle();
  await mkdir(join(runsDir, '20261220-030000-autopilot'));
  await writeFile(
    join(runsDir, '20261220-030000-autopilot', 'events.jsonl'),
    [
      { ts: '2026-12-20T03:00:00.000Z', type: 'autopilot.started', goal: 'improve', focus: '앱', limits: { maxCycles: 1, maxCalls: 30, perMeetingCalls: 10, until: '2026-12-20T05:00:00.000Z' } },
      { ts: '2026-12-20T03:10:00.000Z', type: 'autopilot.meeting', meetingId: id, calls: 4, totalCalls: 5 },
      { ts: '2026-12-20T03:10:01.000Z', type: 'autopilot.stopped', reason: 'cycles', cycles: 1, calls: 5 },
    ]
      .map((e) => JSON.stringify(e))
      .join('\n'),
  );
  await writeFile(join(reportsDir, 'morning.md'), '# 아침 보고\n\n밤사이 한 일입니다. 어댑터를 고쳤습니다.\n');
  await writeFile(join(reportsDir, 'notes.txt'), '무시되는 파일');

  const docs = await listDocs({ runsDir, reportsDir });
  assert.deepEqual(docs.map((d) => d.kind).sort(), ['autopilot', 'decision', 'report']);
  const decision = docs.find((d) => d.kind === 'decision')!;
  assert.equal(decision.summary, 'JSONL 유지가 결론입니다');
  assert.equal(decision.status, 'pending');
  assert.equal(docs.find((d) => d.kind === 'autopilot')!.summary, '회의 1건 · 호출 5회 · 정한 회의 수 마침');

  const found = await listDocs({ runsDir, reportsDir }, '어댑터');
  assert.deepEqual(found.map((d) => d.kind), ['report'], '본문까지 찾는다');
  assert.match(found[0]!.match!, /어댑터/);

  const detail = await readDoc({ runsDir, reportsDir }, decision.id);
  assert.match(detail.markdown, /# 결정 문서 — 저장 방식/);
  assert.equal((await usageSummary({ runsDir, reportsDir })).planCalls, 1, '자율 모드 호출 5 - 회의 4 = 안건 찾기 1');

  for (const bad of ['report:../secret.md', 'decision:..\\x', 'autopilot:a/b', 'other:x']) assert.throws(() => docPath({ runsDir, reportsDir }, bad), /잘못된 문서 id/);
});

test('제목 목록: 2·3단계 제목만, 블록 번호는 parseMarkdown과 같고 굵게 표시는 글자만', () => {
  const md = '# 문서\n\n## 결론\n본문\n\n### **세부** 항목\n- a\n\n## 반대 의견\n';
  const toc = outline(md);
  assert.deepEqual(toc.map((h) => [h.level, h.title]), [[2, '결론'], [3, '세부 항목'], [2, '반대 의견']]);
  const blocks = parseMarkdown(md);
  for (const h of toc) assert.equal(blocks[h.at]!.k, 'h');
});

test('목록 들여쓰기: 2칸마다 한 단계 하위 항목, 한 번에 한 단계까지만, 들여쓰지 않은 목록은 그대로', () => {
  const md = '- 결재함\n  - 다음 결재\n  - 의견 문구\n      - 너무 깊은 항목\n- 자율 모드\n\n1. 커밋\n2. 결재\n   - 표 참고\n';
  const blocks = parseMarkdown(md);
  const ul = blocks[0] as { k: string; items: unknown[]; depth?: number[] };
  assert.equal(ul.k, 'ul');
  assert.deepEqual(ul.depth, [0, 1, 1, 2, 0], '6칸 들여쓰기도 앞 항목보다 한 단계만 깊어진다');
  const ol = blocks[1] as { k: string; items: unknown[]; depth?: number[] };
  assert.equal(ol.k, 'ol');
  assert.deepEqual(ol.depth, [0, 0, 1], '번호 목록 아래 하위 항목도 같은 목록에 붙는다');
  const flat = parseMarkdown('- a\n- b\n') [0] as { depth?: number[] };
  assert.equal(flat.depth, undefined, '들여쓰기가 없으면 예전 모양 그대로');
});
