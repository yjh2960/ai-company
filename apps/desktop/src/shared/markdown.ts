// 결정 문서·보고서에 쓰는 마크다운의 작은 부분집합 → 블록 목록. HTML은 만들지 않는다 (화면은 React 요소로만 그린다).
export type Inline = { t: 'text' | 'bold' | 'code'; v: string };

export type Block =
  | { k: 'h'; level: 1 | 2 | 3; text: Inline[] }
  | { k: 'p'; text: Inline[] }
  /** depth[i]: 항목 i의 들여쓰기 단계 (0 = 바깥, 2칸마다 한 단계). 없으면 모두 0 */
  | { k: 'ul' | 'ol'; items: Inline[][]; depth?: number[] }
  | { k: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { k: 'hr' };

/** **굵게**, `코드`만 */
export function parseInline(s: string): Inline[] {
  const out: Inline[] = [];
  const re = /\*\*(.+?)\*\*|`([^`]+)`/g;
  let last = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (m.index > last) out.push({ t: 'text', v: s.slice(last, m.index) });
    out.push(m[1] !== undefined ? { t: 'bold', v: m[1] } : { t: 'code', v: m[2]! });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ t: 'text', v: s.slice(last) });
  return out;
}

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => parseInline(c.trim()));

export function parseMarkdown(md: string): Block[] {
  const lines = md.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/);
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ k: 'p', text: parseInline(para.join(' ')) });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) {
      flush();
      blocks.push({ k: 'h', level: h[1]!.length as 1 | 2 | 3, text: parseInline(h[2]!) });
      continue;
    }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      flush();
      blocks.push({ k: 'hr' });
      continue;
    }
    const li = line.match(/^(\s*)([-*]|\d+\.)\s+(.*)$/);
    if (li) {
      flush();
      const kind = /\d/.test(li[2]!) ? 'ol' : 'ul';
      const indent = li[1]!.replace(/\t/g, '    ').length;
      const prev = blocks.at(-1);
      const list = prev && (prev.k === 'ul' || prev.k === 'ol') ? prev : undefined;
      // 들여쓴 항목은 앞 목록의 하위 항목 (한 번에 한 단계까지만 깊어진다)
      if (list && indent >= 2) {
        const depth = (list.depth ??= list.items.map(() => 0));
        depth.push(Math.min(Math.floor(indent / 2), (depth.at(-1) ?? 0) + 1, 3));
        list.items.push(parseInline(li[3]!));
      } else if (list && list.k === kind) {
        list.items.push(parseInline(li[3]!));
        list.depth?.push(0);
      } else blocks.push({ k: kind, items: [parseInline(li[3]!)] });
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] ?? '')) {
      flush();
      const head = cells(line);
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]!)) rows.push(cells(lines[i++]!));
      i--;
      blocks.push({ k: 'table', head, rows });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const prev = blocks.at(-1);
    if (/^\s{2,}\S/.test(line) && !para.length && prev && (prev.k === 'ul' || prev.k === 'ol')) {
      prev.items[prev.items.length - 1]!.push({ t: 'text', v: ` ${line.trim()}` });
      continue;
    }
    para.push(line.trim());
  }
  flush();
  return blocks;
}

/** 검색 결과 미리보기: 검색어 주변 문장 */
export function snippet(text: string, query: string, width = 60): string {
  const i = text.toLowerCase().indexOf(query.toLowerCase());
  if (i < 0) return '';
  const start = Math.max(0, i - width);
  const end = Math.min(text.length, i + query.length + width);
  return `${start ? '…' : ''}${text.slice(start, end).replace(/\s+/g, ' ')}${end < text.length ? '…' : ''}`;
}

/** 문서 제목 목록(2·3단계): "제목으로 이동"에 쓴다. at = parseMarkdown 블록 번호 (Markdown의 제목 id와 같다) */
export function outline(md: string): { at: number; level: 2 | 3; title: string }[] {
  return parseMarkdown(md).flatMap((b, at) => (b.k === 'h' && b.level > 1 ? [{ at, level: b.level as 2 | 3, title: b.text.map((p) => p.v).join('') }] : []));
}
