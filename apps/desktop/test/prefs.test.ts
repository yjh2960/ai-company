import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cleanNotify, DEFAULT_NOTIFY, loadNotifyPrefs, saveNotifyPrefs } from '../src/main/prefs.ts';

test('알림 설정: 처음엔 모두 켜짐, 저장한 값을 읽고, 이상한 값은 버린다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'prefs-'));
  const file = join(dir, 'prefs.json');
  assert.deepEqual(await loadNotifyPrefs(file), DEFAULT_NOTIFY);
  await saveNotifyPrefs(file, { approval: true, reminder: false, autopilot: false });
  assert.deepEqual(await loadNotifyPrefs(file), { approval: true, reminder: false, autopilot: false });
  assert.deepEqual(cleanNotify({ approval: 'no' as unknown as boolean, hack: true } as never), DEFAULT_NOTIFY);
  await writeFile(file, '{ 깨진 파일');
  assert.deepEqual(await loadNotifyPrefs(file), DEFAULT_NOTIFY, '파일이 깨져도 기본값으로 동작');
});
