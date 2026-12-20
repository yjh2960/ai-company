import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface PastMeeting {
  id: string;
  topic: string;
  adopted?: string;
  conclusion?: string;
  /** 회의 진행 중 생긴 문제 (형식 오류, 발언 실패, 확인 못 한 근거) — 일하는 방식 개선의 재료 */
  issues: { badJson: number; failed: number; unverified: number };
  origin?: string;
  /** 대표가 회의 중에 보낸 지시 (자율 모드가 다음 안건을 고를 때도 따른다) */
  instructions?: string[];
}

/** runs/ 아래 최근 회의 요약 (최근 것 먼저) */
export async function recentMeetings(runsDir: string, limit = 12): Promise<PastMeeting[]> {
  if (!existsSync(runsDir)) return [];
  const ids = (await readdir(runsDir)).filter((d) => /^[\w-]+$/.test(d)).sort().reverse();
  const out: PastMeeting[] = [];
  for (const id of ids) {
    if (out.length >= limit) break;
    const file = join(runsDir, id, 'events.jsonl');
    if (!existsSync(file)) continue;
    let topic = '';
    let origin: string | undefined;
    let adopted: string | undefined;
    let conclusion: string | undefined;
    const issues = { badJson: 0, failed: 0, unverified: 0 };
    const instructions: string[] = [];
    for (const line of (await readFile(file, 'utf8')).split(/\r?\n/)) {
      if (!line.trim()) continue;
      let e: Record<string, unknown>;
      try {
        e = JSON.parse(line);
      } catch {
        continue;
      }
      if (e.type === 'meeting.started') {
        const agenda = e.agenda as { topic?: string; origin?: string } | undefined;
        topic = agenda?.topic ?? '';
        origin = agenda?.origin;
      } else if (e.type === 'verdict') {
        const v = e.verdict as { adopted?: string; conclusion?: string; unverified?: unknown[] } | undefined;
        adopted = v?.adopted;
        conclusion = v?.conclusion?.slice(0, 300);
        issues.unverified = v?.unverified?.length ?? 0;
      } else if (e.type === 'agent.bad_json') issues.badJson++;
      else if (e.type === 'agent.failed') issues.failed++;
      else if (e.type === 'owner.instruction' && typeof e.text === 'string' && e.text.trim()) instructions.push(e.text.trim().slice(0, 300));
    }
    if (topic) out.push({ id, topic, adopted, conclusion, issues, origin, instructions });
  }
  return out;
}
