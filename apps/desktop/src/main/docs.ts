// 보고서함: 회의 기록·자율 모드 기록·reports/*.md를 읽어 문서 목록·본문·검색·사용량을 만든다 (읽기만 한다)
import { existsSync, statSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { autopilotReport } from '../shared/autopilotState.ts';
import { snippet } from '../shared/markdown.ts';
import { buildView } from '../shared/meetingState.ts';
import type { AutopilotEvent, DocDetail, DocSummary, MeetingEvent, UsageReport } from '../shared/types.ts';
import { meetingUsage, summarizeUsage } from '../shared/usage.ts';
import { listMeetings, readMeetingEvents } from './meetings.ts';

const ID = /^[\w-]+$/;
const REPORT = /^[\w.-]+\.md$/;
const HANDLED = ['pending', 'held', 'approved', 'changes', 'rejected'];

export interface DocDirs {
  runsDir: string;
  reportsDir: string;
  /** 지금 돌고 있는 자율 모드 실행 폴더 이름 */
  liveAutopilot?: () => string | undefined;
}

const firstLine = (s: string, n = 140) => {
  const line = s.replace(/\s+/g, ' ').trim();
  return line.length > n ? `${line.slice(0, n)}…` : line;
};

async function autopilotIds(runsDir: string): Promise<string[]> {
  if (!existsSync(runsDir)) return [];
  return (await readdir(runsDir)).filter((d) => ID.test(d) && /-autopilot(-\d+)?$/.test(d) && existsSync(join(runsDir, d, 'events.jsonl')));
}

async function reportFiles(reportsDir: string): Promise<string[]> {
  if (!existsSync(reportsDir)) return [];
  return (await readdir(reportsDir)).filter((f) => REPORT.test(f));
}

/** 문서 목록 (최근 것 먼저). 검색어가 있으면 제목·요약·본문에서 찾고 나온 부분을 붙인다. */
export async function listDocs(dirs: DocDirs, query = ''): Promise<DocSummary[]> {
  const q = query.trim().toLowerCase();
  const out: { doc: DocSummary; body: () => Promise<string> }[] = [];

  for (const m of await listMeetings(dirs.runsDir)) {
    if (!HANDLED.includes(m.status)) continue;
    const events = await readMeetingEvents(dirs.runsDir, m.id);
    const v = buildView(events);
    const file = join(dirs.runsDir, m.id, 'decision.md');
    const missing = !existsSync(file);
    out.push({
      doc: {
        id: `decision:${m.id}`,
        kind: 'decision',
        title: m.topic,
        summary: firstLine(v.verdict?.conclusion ?? '(의장이 결론을 내지 않음)'),
        at: m.endedAt ?? m.startedAt,
        author: v.chair?.name ?? '의장',
        status: m.status,
        meetingId: m.id,
        ...(missing ? { missing } : {}),
      },
      body: async () => (missing ? '' : readFile(file, 'utf8')),
    });
  }

  for (const id of await autopilotIds(dirs.runsDir)) {
    const r = autopilotReport(await readEvents(join(dirs.runsDir, id, 'events.jsonl')), dirs.liveAutopilot?.() === id);
    if (!r.at) continue;
    out.push({ doc: { id: `autopilot:${id}`, kind: 'autopilot', title: r.title, summary: r.summary, at: r.at, author: '메인 AI' }, body: async () => r.markdown });
  }

  for (const f of await reportFiles(dirs.reportsDir)) {
    const path = join(dirs.reportsDir, f);
    const text = await readFile(path, 'utf8');
    const title = text.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? f;
    const para = text.split(/\r?\n/).find((l) => l.trim() && !l.startsWith('#')) ?? '';
    out.push({
      doc: { id: `report:${f}`, kind: 'report', title, summary: firstLine(para.replace(/^[-*]\s+/, '')), at: statSync(path).mtime.toISOString(), author: f },
      body: async () => text,
    });
  }

  const docs: DocSummary[] = [];
  for (const { doc, body } of out) {
    if (!q) {
      docs.push(doc);
      continue;
    }
    const head = `${doc.title}\n${doc.summary}`;
    if (head.toLowerCase().includes(q)) {
      docs.push({ ...doc, match: snippet(head, q) });
      continue;
    }
    const text = await body();
    if (text.toLowerCase().includes(q)) docs.push({ ...doc, match: snippet(text, q) });
  }
  return docs.sort((a, b) => b.at.localeCompare(a.at));
}

async function readEvents(file: string): Promise<AutopilotEvent[]> {
  return (await readFile(file, 'utf8'))
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .flatMap((l) => {
      try {
        return [JSON.parse(l) as AutopilotEvent];
      } catch {
        return [];
      }
    });
}

/** id → 디스크 경로 (밖으로 나가지 못하게 이름 모양을 먼저 본다) */
export function docPath(dirs: DocDirs, id: string): string {
  const [kind, name = ''] = id.split(/:(.*)/s);
  if (kind === 'decision' && ID.test(name)) return join(dirs.runsDir, name, 'decision.md');
  if (kind === 'autopilot' && ID.test(name)) return join(dirs.runsDir, name, 'events.jsonl');
  if (kind === 'report' && REPORT.test(name)) return join(dirs.reportsDir, name);
  throw new Error(`잘못된 문서 id: ${id}`);
}

export async function readDoc(dirs: DocDirs, id: string): Promise<DocDetail> {
  docPath(dirs, id); // 모양 검사
  const doc = (await listDocs(dirs)).find((d) => d.id === id);
  if (!doc) throw new Error('문서를 찾을 수 없습니다');
  const path = docPath(dirs, id);
  if (doc.kind === 'autopilot') return { ...doc, markdown: autopilotReport(await readEvents(path), dirs.liveAutopilot?.() === id.slice('autopilot:'.length)).markdown };
  return { ...doc, markdown: existsSync(path) ? await readFile(path, 'utf8') : '' };
}

/** 모든 회의의 AI별 사용량 + 자율 모드의 안건 찾기 호출 */
export async function usageSummary(dirs: DocDirs): Promise<UsageReport> {
  const per: ReturnType<typeof meetingUsage>[] = [];
  for (const m of await listMeetings(dirs.runsDir)) per.push(meetingUsage((await readMeetingEvents(dirs.runsDir, m.id)) as MeetingEvent[]));
  let planCalls = 0;
  for (const id of await autopilotIds(dirs.runsDir)) planCalls += autopilotReport(await readEvents(join(dirs.runsDir, id, 'events.jsonl'))).planCalls;
  return { ...summarizeUsage(per), planCalls };
}
