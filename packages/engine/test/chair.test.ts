import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { MockAdapter } from '../src/adapters/mock.ts';
import { runMeeting } from '../src/meeting.ts';
import { localStamp } from '../src/decision.ts';
import { verdictPrompt } from '../src/prompts.ts';
import type { AskRequest } from '../src/types.ts';

const ROLES = fileURLToPath(new URL('../../../org/roles', import.meta.url));
const isBoard = (r: AskRequest) => r.prompt.includes('"type":"state_board"');

function meeting(opts: { minRounds?: number; maxRounds?: number }) {
  const debater = (id: string) => ({
    id,
    name: id,
    adapter: new MockAdapter('mock', (req) =>
      req.prompt.includes('1라운드(독립 답변)')
        ? JSON.stringify({ type: 'proposal', position: `${id} 안` })
        : JSON.stringify({ type: 'rebuttal', position: `${id} 유지`, critiques: [{ target: 'A', weakness: 'w' }] }),
    ),
  });
  const chair = new MockAdapter('mock', (req) =>
    isBoard(req)
      ? JSON.stringify({ type: 'state_board', consensus: true, next_question: 'q' })
      : JSON.stringify({ type: 'verdict', adopted: 'A', conclusion: 'c', verified: ['PLAN.md: "엔진 먼저 검증"'], unverified: ['PRODUCT.md:56 — 해당 문구 없음'] }),
  );
  const d1 = debater('d1');
  return mkdtemp(join(tmpdir(), 'chair-test-')).then(async (outDir) => ({
    d1,
    chair,
    result: await runMeeting({
      agenda: { topic: 't', constraints: [], readableDir: 'C:/proj' },
      chair: { id: 'chair', name: '의장', adapter: chair },
      debaters: [d1, debater('d2')],
      maxRounds: opts.maxRounds ?? 3,
      minRounds: opts.minRounds,
      rolesDir: ROLES,
      outDir,
      random: () => 0,
    }),
  }));
}

test('minRounds: 의장이 1라운드에 합의로 봐도 최소 라운드까지 반박을 이어간다', async () => {
  const { result, d1 } = await meeting({ minRounds: 2 });
  assert.equal(result.rounds, 2);
  assert.equal(d1.adapter.calls.length, 2);
  assert.ok(d1.adapter.calls[1]!.prompt.includes('2라운드(반박·보완)'));
  assert.equal(result.earlyStop, true, '2라운드에서 합의로 3라운드 전에 끝남');
});

test('minRounds가 maxRounds보다 커도 maxRounds를 넘지 않는다', async () => {
  const { result } = await meeting({ minRounds: 5, maxRounds: 2 });
  assert.equal(result.rounds, 2);
});

test('결정 문서에 의장이 확인한 근거와 확인 못 한 근거가 나뉘어 남는다', async () => {
  const { result } = await meeting({});
  const doc = await readFile(result.decisionFile, 'utf8');
  assert.match(doc, /## 근거 확인/);
  assert.match(doc, /\*\*확인함\*\*\n- PLAN\.md: "엔진 먼저 검증"/);
  assert.match(doc, /\*\*확인 안 함\*\*\n- PRODUCT\.md:56/);
});

test('판정 프롬프트: 읽을 수 있으면 직접 대조를, 없으면 "확인 안 함"을 요구하고 둘 다 날조를 금지한다', () => {
  const withFiles = verdictPrompt({ topic: 't', constraints: [], readableDir: 'C:/proj' }, {}, []);
  assert.match(withFiles, /C:\/proj 안에서 직접 열어 대조/);
  const noFiles = verdictPrompt({ topic: 't', constraints: [] }, {}, []);
  assert.match(noFiles, /파일을 읽을 도구가 없습니다/);
  for (const p of [withFiles, noFiles]) assert.match(p, /직접 읽지 않은 것을 확인했다고 쓰지 마세요/);
});

test('결정 문서 시각: 이 PC 시간대로 "YYYY-MM-DD HH:mm (UTC+n)", 날짜가 아니면 그대로', () => {
  const prev = process.env.TZ;
  try {
    process.env.TZ = 'Asia/Seoul';
    assert.equal(localStamp(new Date('2026-12-19T17:27:59.822Z')), '2026-12-20 02:27 (UTC+9)');
    assert.equal(localStamp('2026-12-20T04:00:00.000Z'), '2026-12-20 13:00 (UTC+9)');
    process.env.TZ = 'Asia/Kolkata';
    assert.equal(localStamp('2026-12-20T04:00:00.000Z'), '2026-12-20 09:30 (UTC+5:30)');
    process.env.TZ = 'America/New_York';
    assert.equal(localStamp('2026-12-20T04:00:00.000Z'), '2026-12-19 23:00 (UTC-5)');
  } finally {
    if (prev === undefined) delete process.env.TZ;
    else process.env.TZ = prev;
  }
  assert.equal(localStamp('t1'), 't1', '날짜가 아니면 받은 글자 그대로');
});
