import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isDriveRoot, validateProjectFolder } from '../src/shared/companyRules.ts';

test('드라이브 전체는 프로젝트 폴더로 쓰지 않는다 (C:\\, D:, 공유 폴더 맨 위, /)', () => {
  for (const p of ['C:\\', 'C:', 'c:/', ' D:\\\\ ', '\\', '/', '\\\\server\\share', '\\\\server\\share\\']) assert.equal(isDriveRoot(p), true, p);
  for (const p of ['C:\\ai', 'C:\\Users\\pc\\Documents\\기본 프로젝트', 'D:\\work\\', '\\\\server\\share\\proj', '/home/me', '']) assert.equal(isDriveRoot(p), false, p);
  assert.throws(() => validateProjectFolder('C:\\'), /드라이브 전체/);
  assert.doesNotThrow(() => validateProjectFolder('C:\\ai'));
});
