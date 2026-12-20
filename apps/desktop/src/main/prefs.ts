// 앱 설정 (사용자 폴더의 prefs.json): 지금은 Windows 알림 종류별 켜기·끄기
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { NotifyPrefs } from '../shared/types.ts';

export const DEFAULT_NOTIFY: NotifyPrefs = { approval: true, reminder: true, autopilot: true };

export async function loadNotifyPrefs(file: string): Promise<NotifyPrefs> {
  if (!existsSync(file)) return { ...DEFAULT_NOTIFY };
  try {
    const j = JSON.parse(await readFile(file, 'utf8')) as { notify?: Partial<NotifyPrefs> };
    return cleanNotify({ ...DEFAULT_NOTIFY, ...j.notify });
  } catch {
    return { ...DEFAULT_NOTIFY };
  }
}

/** 화면에서 넘어온 값: 아는 항목의 참/거짓만 받는다 */
export function cleanNotify(p: Partial<NotifyPrefs>): NotifyPrefs {
  const out = { ...DEFAULT_NOTIFY };
  for (const k of Object.keys(DEFAULT_NOTIFY) as (keyof NotifyPrefs)[]) if (typeof p[k] === 'boolean') out[k] = p[k]!;
  return out;
}

export async function saveNotifyPrefs(file: string, p: Partial<NotifyPrefs>): Promise<NotifyPrefs> {
  const notify = cleanNotify(p);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify({ notify }, null, 2)}\n`, 'utf8');
  return notify;
}
