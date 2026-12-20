import { CRITERIA, type Board, type Verdict } from './model.ts';
import type { Agenda } from './prompts.ts';

export interface DecisionInput {
  agenda: Agenda;
  verdict: Verdict;
  board: Board;
  date: Date;
  chair: string;
  authors: { label: string; name: string }[];
  rounds: number;
  maxRounds: number;
  calls: number;
  earlyStop: boolean;
  /** 대표가 "지금 결론"으로 회의를 끝냈다 */
  ownerConcluded?: boolean;
}

const cell = (s: unknown) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const list = (items: string[] | undefined) => (items?.length ? items.map((s) => `- ${s}`).join('\n') : '- (없음)');

/** 대표 결재용 결정 문서 (마크다운) */
/** 사람이 읽는 문서용 시각: 이 PC의 시간대로 "2026-12-20 02:27 (UTC+9)". 날짜가 아니면 받은 글자 그대로. */
export function localStamp(d: Date | string): string {
  const t = typeof d === 'string' ? new Date(d) : d;
  if (Number.isNaN(t.getTime())) return String(d);
  const p = (n: number) => String(n).padStart(2, '0');
  const off = -t.getTimezoneOffset();
  const zone = `UTC${off >= 0 ? '+' : '-'}${Math.floor(Math.abs(off) / 60)}${Math.abs(off) % 60 ? ':' + p(Math.abs(off) % 60) : ''}`;
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())} (${zone})`;
}

export function renderDecision(d: DecisionInput): string {
  const { verdict: v, board: b } = d;
  const header = `| 안 | 요약 | ${CRITERIA.join(' | ')} | 합계 |`;
  const sep = `|---|---|${CRITERIA.map(() => '---:').join('|')}|---:|`;
  const rows = (v.options ?? []).map((o) => {
    const scores = CRITERIA.map((c) => o.scores?.[c]);
    const total = scores.reduce<number>((sum, s) => sum + (typeof s === 'number' ? s : 0), 0);
    return `| ${o.id}안 | ${cell(o.summary)} | ${scores.map((s) => cell(s ?? '-')).join(' | ')} | ${total} |`;
  });
  const reasons = (v.options ?? [])
    .map((o) => `### ${o.id}안\n${CRITERIA.map((c) => `- ${c}: ${o.reasons?.[c] ?? '(근거 없음)'}`).join('\n')}`)
    .join('\n\n');
  const rejected = [...(v.rejected ?? []), ...(b.rejected ?? [])]
    .filter((r, i, all) => all.findIndex((x) => x.id === r.id) === i)
    .map((r) => `- ${r.id}안: ${r.reason}`);
  const issues = b.open_issues?.map((i) => `${i.issue} (찬: ${i.for ?? '-'} / 반: ${i.against ?? '-'})`);
  const adopted = v.adopted && v.adopted !== '없음' && v.adopted !== '절충' ? `${v.adopted}안` : (v.adopted ?? '-');

  return `# 결정 문서 — ${d.agenda.topic}

상태: **대표 결재 대기**

- 일시: ${localStamp(d.date)}
- 의장: ${d.chair}
- 라운드: ${d.rounds} / ${d.maxRounds}${d.earlyStop ? (d.ownerConcluded ? ' (대표 지시로 조기 결론)' : ' (합의로 조기 종료)') : ''}
- 호출 수: ${d.calls}

## 대표가 정한 제약
${list(d.agenda.constraints)}
${d.agenda.ownerNotes?.length ? `\n## 회의 중 대표 지시\n${list(d.agenda.ownerNotes)}\n` : ''}
## 결론
**채택: ${adopted}**

${v.conclusion ?? '(의장이 결론을 내지 않음)'}

## 채점표 (의장은 작성자를 모른 채 채점함)
${header}
${sep}
${rows.join('\n') || '| - | (채점 없음) |'}

## 가장 강한 반대 의견
${v.strongest_dissent ?? '(없음)'}

## 근거 확인
의장이 파일에서 직접 대조한 근거와 대조하지 못한 근거입니다. "확인 안 함"인 근거는 토론자의 주장일 뿐입니다.

**확인함**
${list(v.verified)}

**확인 안 함**
${list(v.unverified)}

## 합의된 점
${list(b.agreed)}

## 남은 쟁점
${list(issues)}

## 반려
${rejected.length ? rejected.join('\n') : '- (없음)'}

## 할 일 초안
${list(v.todo_draft)}

## 채점 근거
${reasons || '(없음)'}

## 안 작성자 공개 (판정 후)
| 안 | 작성자 |
|---|---|
${d.authors.map((a) => `| ${a.label}안 | ${a.name} |`).join('\n')}

---
회의 전체 기록: 같은 폴더의 \`events.jsonl\`
`;
}
