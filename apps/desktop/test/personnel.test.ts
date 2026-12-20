import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_STAFF as ENGINE_MAX, MODEL_CATALOG } from '../../../packages/engine/src/org.ts';
import { DEFAULT_RULES, MAX_STAFF, ROLE_DEFAULTS } from '../src/shared/companyDefaults.ts';
import { nextName, personnelChanges, type StaffRow } from '../src/shared/personnel.ts';
import type { Staff } from '../src/shared/types.ts';

const staff: Staff[] = [
  { name: '의장', role: 'chair', kind: 'claude', model: 'opus', inMeetings: false, reason: '' },
  { name: 'Codex', role: 'developer', kind: 'codex', model: 'gpt-6-luna', inMeetings: true, reason: '' },
  { name: 'Gemini', role: 'reviewer', kind: 'gemini', model: 'default', inMeetings: true, reason: '' },
  { name: 'PM', role: 'pm', kind: 'claude', model: 'sonnet', inMeetings: false, reason: '' },
];

test('화면 기본값이 엔진과 맞는다 (정원, 직책 기본 모델은 실제 고를 수 있는 모델)', () => {
  assert.equal(MAX_STAFF, ENGINE_MAX);
  for (const d of Object.values(ROLE_DEFAULTS)) assert.ok(MODEL_CATALOG[d.kind]?.includes(d.model), `${d.kind}:${d.model}`);
  assert.ok(DEFAULT_RULES.minRounds <= DEFAULT_RULES.maxRounds);
});

test('인사 기록: 채용·해임·이름·직책·모델·회의 참석·회의 규칙 변경을 문장으로 남긴다', () => {
  const rows: StaffRow[] = [
    { staff: staff[0]!, orig: 0 },
    { staff: { ...staff[1]!, name: 'Codex-개발', model: 'gpt-5.6-terra' }, orig: 1 },
    { staff: { ...staff[3]!, role: 'developer', inMeetings: true }, orig: 3 },
    { staff: { name: 'Codex-2', role: 'developer', kind: 'codex', model: 'gpt-6-luna', inMeetings: true, reason: '대표가 채용' } },
  ];
  const out = personnelChanges(staff, rows, DEFAULT_RULES, { ...DEFAULT_RULES, maxRounds: 4 }, 'T');
  assert.deepEqual(
    out.map((e) => e.text),
    [
      '해임 — Gemini (리뷰/QA)',
      '이름 변경 — Codex → Codex-개발',
      '모델 변경 — Codex-개발: gpt-6-luna → gpt-5.6-terra',
      '직책 변경 — PM: PM → 개발',
      '회의 참석 — PM: 불참 → 참석',
      '채용 — Codex-2 (개발, codex:gpt-6-luna)',
      '회의 규칙 변경 — 최대 라운드 3 → 4',
    ],
  );
  assert.ok(out.every((e) => e.by === 'owner' && e.at === 'T'));
  assert.deepEqual(personnelChanges(staff, staff.map((s, i) => ({ staff: s, orig: i })), DEFAULT_RULES, DEFAULT_RULES, 'T'), [], '바뀐 게 없으면 기록도 없다');
});

test('같은 AI로 더 뽑을 때 이름은 Codex, Codex-2, Codex-3 순서', () => {
  assert.equal(nextName('Codex', ['의장']), 'Codex');
  assert.equal(nextName('Codex', ['Codex']), 'Codex-2');
  assert.equal(nextName('Codex', ['Codex', 'Codex-2']), 'Codex-3');
});

test('기본 조직 (메인 AI 제안 실패 시): 연결된 AI로 토론자 2명 이상, 서로 다른 AI 먼저, 회사 검증 통과', async () => {
  const { defaultStaff } = await import('../src/shared/companyDefaults.ts');
  const { validateCompanyShape } = await import('../src/shared/companyRules.ts');
  const all = [
    { kind: 'claude', models: ['opus', 'sonnet', 'haiku'] },
    { kind: 'codex', models: ['gpt-6-luna', 'gpt-5.6-terra'] },
    { kind: 'gemini', models: ['default'] },
  ];
  const full = defaultStaff({ kind: 'claude', model: 'opus' }, all);
  assert.deepEqual(
    full.map((s) => [s.name, s.role, `${s.kind}:${s.model}`]),
    [
      ['의장', 'chair', 'claude:opus'],
      ['Codex', 'developer', 'codex:gpt-6-luna'],
      ['Gemini', 'reviewer', 'gemini:default'],
      ['Claude', 'developer', 'claude:sonnet'],
    ],
  );
  const onlyClaude = defaultStaff({ kind: 'claude', model: 'opus' }, [all[0]!]);
  assert.deepEqual(onlyClaude.map((s) => `${s.name}:${s.model}`), ['의장:opus', 'Claude:sonnet', 'Claude-2:haiku']);
  const withLocal = defaultStaff({ kind: 'claude', model: 'opus' }, [all[0]!, { kind: 'strata', models: ['qwen3.8-flash-next'] }]);
  assert.deepEqual(withLocal.map((s) => `${s.name}:${s.role}`), ['의장:chair', 'Claude:developer', 'Strata:reviewer']);
  for (const staff of [full, onlyClaude, withLocal]) {
    assert.doesNotThrow(() => validateCompanyShape({ version: 1, work: 'w', project: 'p', createdAt: '', staff }));
  }
});
