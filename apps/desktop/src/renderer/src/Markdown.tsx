import { parseMarkdown, type Inline } from '../../shared/markdown.ts';

/** 결정 문서·보고서 본문. HTML을 넣지 않고 React 요소로만 그린다 (AI가 쓴 글 안의 태그는 글자 그대로 보인다). */
export function Markdown({ text, anchors }: { text: string; /** 주면 제목에 id(`${anchors}-블록번호`)를 단다 */ anchors?: string }) {
  return (
    <>
      {parseMarkdown(text).map((b, i) => {
        switch (b.k) {
          case 'h':
            {
              const id = anchors ? `${anchors}-${i}` : undefined;
              return b.level === 1 ? <h1 key={i} id={id}>{inl(b.text)}</h1> : b.level === 2 ? <h2 key={i} id={id}>{inl(b.text)}</h2> : <h3 key={i} id={id}>{inl(b.text)}</h3>;
            }
          case 'p':
            return <p key={i}>{inl(b.text)}</p>;
          case 'ul':
          case 'ol':
            return <List key={i} ordered={b.k === 'ol'} nodes={listTree(b.items, b.depth)} />;
          case 'table':
            return (
              <div key={i} className="table-scroll">
                <table className="usage-table">
                  <thead>
                    <tr>
                      {b.head.map((c, j) => (
                        <th key={j}>{inl(c)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((r, j) => (
                      <tr key={j}>
                        {r.map((c, k) => (
                          <td key={k}>{inl(c)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case 'hr':
            return <hr key={i} />;
        }
      })}
    </>
  );
}

function inl(parts: Inline[]) {
  return parts.map((p, i) => (p.t === 'bold' ? <b key={i}>{p.v}</b> : p.t === 'code' ? <code key={i}>{p.v}</code> : <span key={i}>{p.v}</span>));
}

type ListNode = { text: Inline[]; kids: ListNode[] };

/** 평평한 항목 + 들여쓰기 단계 → 중첩 목록 */
function listTree(items: Inline[][], depth?: number[]): ListNode[] {
  const root: ListNode[] = [];
  const stack: ListNode[][] = [root];
  items.forEach((text, i) => {
    const d = Math.min(depth?.[i] ?? 0, stack.length - 1);
    stack.length = d + 1;
    const node: ListNode = { text, kids: [] };
    stack[d]!.push(node);
    stack.push(node.kids);
  });
  return root;
}

function List({ ordered, nodes }: { ordered: boolean; nodes: ListNode[] }) {
  const items = nodes.map((n, j) => (
    <li key={j}>
      {inl(n.text)}
      {n.kids.length > 0 && <List ordered={false} nodes={n.kids} />}
    </li>
  ));
  return ordered ? <ol>{items}</ol> : <ul>{items}</ul>;
}
