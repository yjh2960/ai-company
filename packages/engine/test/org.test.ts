import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MockAdapter } from '../src/adapters/mock.ts';
import { MAX_STAFF, normalizeOrg, orgPrompt, proposeOrg } from '../src/org.ts';

const chair = { kind: 'claude', model: 'opus' };
const all = { claude: ['opus', 'sonnet', 'haiku'], codex: ['gpt-6-luna', 'gpt-5.6-terra'], gemini: ['default'] };
const noGemini = { claude: all.claude, codex: all.codex };

test('배치 요청에는 맡길 일, 쓸 수 있는 AI·모델, 의장 고정, 정원이 들어간다', () => {
  const p = orgPrompt('쇼핑몰 웹사이트 만들기', chair, noGemini);
  assert.match(p, /쇼핑몰 웹사이트 만들기/);
  assert.match(p, /- codex: gpt-6-luna/);
  assert.doesNotMatch(p, /gemini/, '연결 안 된 AI는 보여주지 않음');
  assert.match(p, /당신 자신\(claude:opus\)/);
  assert.match(p, new RegExp(`최대 ${MAX_STAFF}명`));
});

test('의장은 대표가 고른 메인 AI로 고정되고, AI가 낸 의장 항목은 무시된다', () => {
  const { staff } = normalizeOrg(
    { staff: [{ name: '다른 의장', role: 'chair', kind: 'codex', model: 'gpt-6-luna' }, { name: 'Codex', role: 'developer', kind: 'codex', model: 'gpt-6-luna', inMeetings: true }, { name: 'Gemini', role: 'reviewer', kind: 'gemini', model: 'default', inMeetings: true }] },
    chair,
    all,
  );
  assert.equal(staff[0]!.role, 'chair');
  assert.equal(staff[0]!.kind, 'claude');
  assert.equal(staff[0]!.model, 'opus');
  assert.equal(staff.filter((s) => s.role === 'chair').length, 1);
});

test('연결 안 된 AI·없는 모델은 빼고 이유를 남긴다', () => {
  const { staff, fixes } = normalizeOrg(
    { staff: [{ role: 'developer', kind: 'codex', model: 'gpt-9' }, { role: 'developer', kind: 'gemini', model: 'default', inMeetings: true }, { role: 'reviewer', kind: 'codex', model: 'gpt-6-luna', inMeetings: true }] },
    chair,
    noGemini,
  );
  assert.equal(staff.length, 2, '의장 + codex 리뷰어만 남음');
  assert.ok(fixes.some((f) => f.includes('codex:gpt-9')));
  assert.ok(fixes.some((f) => f.includes('gemini:default')));
});

test('정원을 넘으면 줄이고, 같은 이름에는 번호를 붙이고, 회의 토론자를 2명 이상으로 채운다', () => {
  const many = Array.from({ length: 8 }, () => ({ name: 'Codex', role: 'developer', kind: 'codex', model: 'gpt-6-luna', inMeetings: false }));
  const { staff, fixes } = normalizeOrg({ staff: many }, chair, all);
  assert.equal(staff.length, MAX_STAFF);
  assert.deepEqual(staff.slice(1, 4).map((s) => s.name), ['Codex', 'Codex-2', 'Codex-3']);
  assert.equal(staff.filter((s) => s.inMeetings).length, 2);
  assert.ok(fixes.some((f) => f.includes('정원')));
  assert.ok(fixes.some((f) => f.includes('토론자')));
});

test('proposeOrg: 메인 AI의 답을 받아 정리하고, 형식이 틀리면 한 번 다시 묻는다', async () => {
  const main = new MockAdapter('opus', (_req, n) =>
    n === 1
      ? '배치는 다음과 같습니다'
      : '```json\n' +
        JSON.stringify({
          summary: '구현 2명과 교차 검수 1명',
          staff: [
            { name: 'Codex', role: 'developer', kind: 'codex', model: 'gpt-6-luna', inMeetings: true, reason: '구현' },
            { name: 'Gemini', role: 'reviewer', kind: 'gemini', model: 'default', inMeetings: true, reason: '다른 AI로 검수' },
          ],
        }) +
        '\n```',
  );
  const r = await proposeOrg(main, '할 일 앱', chair, all);
  assert.equal(main.calls.length, 2);
  assert.equal(r.summary, '구현 2명과 교차 검수 1명');
  assert.deepEqual(r.staff.map((s) => `${s.role}:${s.kind}`), ['chair:claude', 'developer:codex', 'reviewer:gemini']);
});

test('proposeOrg: 쓸 수 있는 직원이 너무 적으면 분명한 오류를 낸다', async () => {
  const main = new MockAdapter('opus', () => JSON.stringify({ staff: [{ role: 'developer', kind: 'codex', model: 'gpt-6-luna' }] }));
  await assert.rejects(proposeOrg(main, '일', chair, noGemini), /2명 미만/);
});
