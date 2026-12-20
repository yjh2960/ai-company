// 대화 화면의 "요약 먼저, 전문은 펼치기": 직원 결과 맨 앞의 "## 요약"을 떼어 먼저 보여 준다
// (직원 지시는 packages/engine/src/delegate.ts의 RESULT_FORMAT·codePrompt)

export interface Summarized {
  /** 먼저 보여 줄 부분 (마크다운) */
  summary: string;
  /** 전문이 요약보다 길어 "전문 보기"가 필요한지 */
  more: boolean;
}

const HEADING = /^#{1,6}\s/;
const SUMMARY_HEADING = /^#{1,6}\s*\**요약\**\s*[:：]?\s*$/;
// 요약: … · **요약:** … · **요약**: …
const SUMMARY_LINE = /^\**\s*요약\s*(?:[:：]\s*\**|\**\s*[:：])\s*(.*)$/;

/**
 * 맨 앞(첫 글줄)이 "## 요약" 제목이면 다음 제목 전까지, "요약: …" 줄이면 그 줄부터 빈 줄 전까지가 요약.
 * 요약이 없는 결과(예전 기록·지시를 따르지 않은 AI)는 글이 있는 앞 3줄을 요약으로 쓴다.
 */
export function summarize(text: string, fallbackLines = 3): Summarized {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((l) => l.trim());
  if (start < 0) return { summary: '', more: false };
  const first = lines[start]!.trim();
  let picked: string[] | undefined;
  let end = start;
  if (SUMMARY_HEADING.test(first)) {
    end = start + 1;
    while (end < lines.length && !HEADING.test(lines[end]!.trim())) end++;
    picked = lines.slice(start + 1, end);
  } else {
    const m = SUMMARY_LINE.exec(first);
    if (m) {
      end = start + 1;
      while (end < lines.length && lines[end]!.trim()) end++;
      picked = [m[1]!, ...lines.slice(start + 1, end)];
    }
  }
  if (picked && picked.some((l) => l.trim())) {
    const summary = picked.join('\n').trim();
    return { summary, more: lines.slice(end).some((l) => l.trim()) };
  }
  const body = lines.filter((l) => l.trim());
  return { summary: body.slice(0, fallbackLines).join('\n'), more: body.length > fallbackLines };
}
