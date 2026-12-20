import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gridMove, isComposeShortcut, nextRowIndex, screenShortcut } from '../src/shared/listNav.ts';

test('목록 키 이동: ↑/↓는 한 줄씩 끝에서 멈추고, Home/End는 처음/끝, 다른 키는 무시', () => {
  assert.equal(nextRowIndex('ArrowDown', 0, 3), 1);
  assert.equal(nextRowIndex('ArrowDown', 2, 3), 2, '끝에서 멈춘다');
  assert.equal(nextRowIndex('ArrowUp', 0, 3), 0, '처음에서 멈춘다');
  assert.equal(nextRowIndex('Home', 2, 3), 0);
  assert.equal(nextRowIndex('End', 0, 3), 2);
  assert.equal(nextRowIndex('Enter', 0, 3), null);
  assert.equal(nextRowIndex('ArrowDown', -1, 3), null, '줄에 초점이 없으면 무시');
});

test('화면 바로 가기: Ctrl+숫자만, 글 쓰는 칸에서는 무시', () => {
  const k = (key: string, mods: Partial<Record<'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey', boolean>> = {}) => ({ key, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...mods });
  assert.equal(screenShortcut(k('2', { ctrlKey: true }), 5, false), 1);
  assert.equal(screenShortcut(k('5', { ctrlKey: true }), 5, false), 4);
  assert.equal(screenShortcut(k('6', { ctrlKey: true }), 5, false), null, '없는 화면');
  assert.equal(screenShortcut(k('0', { ctrlKey: true }), 5, false), null);
  assert.equal(screenShortcut(k('2'), 5, false), null, 'Ctrl 없이');
  assert.equal(screenShortcut(k('2', { ctrlKey: true, shiftKey: true }), 5, false), null);
  assert.equal(screenShortcut(k('2', { ctrlKey: true }), 5, true), null, '쓰던 글을 잃지 않게');
});

test('지시 바로 가기: Ctrl+K만 (Shift·Alt가 섞이면 아님)', () => {
  const k = (key: string, mods: Partial<Record<'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey', boolean>> = {}) => ({ key, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...mods });
  assert.equal(isComposeShortcut(k('k', { ctrlKey: true })), true);
  assert.equal(isComposeShortcut(k('K', { ctrlKey: true })), true, 'Caps Lock이 켜져 있어도');
  assert.equal(isComposeShortcut(k('k')), false);
  assert.equal(isComposeShortcut(k('k', { ctrlKey: true, shiftKey: true })), false);
});

test('보드 화살표: 같은 칸 위아래, 옆 칸은 같은 줄(짧으면 끝)로, 빈 칸은 건너뛰고 끝에서는 그대로', () => {
  const lens = [3, 0, 1, 4]; // 대기 3 · 진행 0 · 리뷰 1 · 완료 4
  assert.deepEqual(gridMove('ArrowDown', 0, 0, lens), { col: 0, row: 1 });
  assert.deepEqual(gridMove('ArrowDown', 0, 2, lens), { col: 0, row: 2 }, '칸 끝에서 그대로');
  assert.deepEqual(gridMove('ArrowUp', 0, 0, lens), { col: 0, row: 0 });
  assert.deepEqual(gridMove('ArrowRight', 0, 2, lens), { col: 2, row: 0 }, '빈 진행 칸을 건너뛰고, 리뷰 칸은 1장이라 그 장으로');
  assert.deepEqual(gridMove('ArrowRight', 2, 0, lens), { col: 3, row: 0 });
  assert.deepEqual(gridMove('ArrowRight', 3, 3, lens), { col: 3, row: 3 }, '오른쪽 끝에서 그대로');
  assert.deepEqual(gridMove('ArrowLeft', 3, 3, lens), { col: 2, row: 0 });
  assert.equal(gridMove('Enter', 0, 0, lens), null);
});
