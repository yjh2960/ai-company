import { useEffect, useMemo, useState } from 'react';
import type { DocDetail, DocKind, DocSummary, UsageReport } from '../../shared/types.ts';
import { api, isPreview } from './api.ts';
import { Markdown } from './Markdown.tsx';
import { outline } from '../../shared/markdown.ts';
import { avatarOf, hhmm, Icon, mmdd, onListKeys, useT } from './ui.tsx';

type Filter = 'all' | DocKind | 'usage';
const USAGE_ID = 'usage';

const KIND: Record<DocKind, { label: string; icon: string }> = {
  decision: { label: 'doc.decision', icon: 'gavel' },
  autopilot: { label: 'doc.autopilot', icon: 'refresh' },
  report: { label: 'doc.report', icon: 'doc' },
};

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: '전체' },
  { id: 'decision', label: 'doc.decision' },
  { id: 'autopilot', label: '자율 모드' },
  { id: 'report', label: 'doc.report' },
  { id: 'usage', label: '사용량' },
];

const STATUS_TERM: Record<string, string> = { pending: 'pending', held: 'hold', approved: 'approve', changes: 'revise', rejected: 'reject' };

/** "오늘" / "어제" / "12/18" */
function dayLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  return diff === 0 ? '오늘' : diff === 1 ? '어제' : mmdd(iso);
}

export function Reports({ onOpenMeeting, onOpenApproval }: { onOpenMeeting: (id: string) => void; onOpenApproval: (id: string) => void }) {
  const t = useT();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [docs, setDocs] = useState<DocSummary[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  // 검색은 입력을 잠깐 멈췄을 때 (본문까지 찾으므로)
  useEffect(() => {
    let gone = false;
    const timer = setTimeout(() => void api.listDocs(query).then((d) => !gone && setDocs(d)), query ? 200 : 0);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [query]);

  const shown = useMemo(() => (docs ?? []).filter((d) => filter === 'all' || d.kind === filter), [docs, filter]);
  const showUsage = filter === 'usage' || (filter === 'all' && !query);

  useEffect(() => {
    if (filter === 'usage') return setSelected(USAGE_ID);
    if (selected && (selected === USAGE_ID ? showUsage : shown.some((d) => d.id === selected))) return;
    setSelected(shown[0]?.id ?? (showUsage ? USAGE_ID : null));
  }, [shown, filter, showUsage, selected]);

  const groups = useMemo(() => {
    const out: { label: string; items: DocSummary[] }[] = [];
    for (const d of shown) {
      const label = dayLabel(d.at);
      const g = out.at(-1);
      if (g?.label === label) g.items.push(d);
      else out.push({ label, items: [d] });
    }
    return out;
  }, [shown]);

  return (
    <section className="screen screen-reports active" aria-label={t('nav.reports')}>
      <aside className="list">
        <div className="list-head">
          <h2>{t('nav.reports')}</h2>
          <span className="muted rep-count">{docs ? `문서 ${docs.length}개` : ''}</span>
        </div>
        <div className="search">
          <label className="search-box">
            <Icon name="search" sm />
            <input className="text" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="제목·본문 검색" aria-label="보고서 검색" />
          </label>
          <div className="filter-row">
            {FILTERS.map((f) => (
              <button key={f.id} className="chip" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
                {f.label.includes('.') ? t(f.label) : f.label}
              </button>
            ))}
          </div>
        </div>
        <div className="list-body" onKeyDown={onListKeys}>
          {showUsage && (
            <button className="row rep-row" aria-selected={selected === USAGE_ID} onClick={() => setSelected(USAGE_ID)}>
              <span className="rep-kind">
                <Icon name="sliders" sm />
              </span>
              <span className="rep-text">
                <span className="row-top">
                  <span className="row-title">AI 사용량</span>
                </span>
                <span className="rep-summary">모든 회의의 AI별 호출·실패·출력 토큰·시간</span>
              </span>
            </button>
          )}
          {groups.map((g) => (
            <div key={g.label} className="rep-group">
              <div className="list-group">{g.label}</div>
              {g.items.map((d) => (
                <button key={d.id} className="row rep-row" aria-selected={selected === d.id} onClick={() => setSelected(d.id)}>
                  <span className="rep-kind">
                    <Icon name={KIND[d.kind].icon} sm />
                  </span>
                  <span className="rep-text">
                    <span className="row-top">
                      <span className="row-title">{d.title}</span>
                      <span className="row-sub">{hhmm(d.at)}</span>
                    </span>
                    <span className="rep-summary">{d.match ?? d.summary}</span>
                    <span className="row-sub">
                      {d.kind === 'report' ? t(KIND.report.label) : `${d.author} · ${t(KIND[d.kind].label)}`}
                      {d.status && <span className={`tag ${d.status === 'approved' ? 'ok' : d.status === 'rejected' ? 'danger' : 'warn'}`}>{t(STATUS_TERM[d.status] ?? 'pending')}</span>}
                      {d.missing && <span className="tag danger">파일을 찾을 수 없음</span>}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          ))}
          {docs && !shown.length && !showUsage && (
            <div className="rep-empty">
              <p className="muted">{query ? `"${query}"가 들어간 문서가 없습니다.` : t('doc.none')}</p>
              {(query || filter !== 'all') && (
                <button
                  className="btn sm"
                  onClick={() => {
                    setQuery('');
                    setFilter('all');
                  }}
                >
                  검색·필터 해제
                </button>
              )}
            </div>
          )}
        </div>
      </aside>

      <article className="doc">
        {selected === USAGE_ID ? (
          <UsageDoc />
        ) : selected ? (
          <DocView key={selected} id={selected} onOpenMeeting={onOpenMeeting} onOpenApproval={onOpenApproval} />
        ) : (
          <div className="empty">
            <Icon name="doc" />
            <p>문서를 고르세요.</p>
          </div>
        )}
      </article>
    </section>
  );
}

function DocView({ id, onOpenMeeting, onOpenApproval }: { id: string; onOpenMeeting: (id: string) => void; onOpenApproval: (id: string) => void }) {
  const t = useT();
  const [doc, setDoc] = useState<DocDetail | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let gone = false;
    api.readDoc(id).then(
      (d) => !gone && setDoc(d),
      (e) => !gone && setError(String(e instanceof Error ? e.message : e)),
    );
    return () => {
      gone = true;
    };
  }, [id]);
  const toc = useMemo(() => (doc && !doc.missing ? outline(doc.markdown) : []), [doc]);
  if (error) return <div className="doc-inner"><div className="banner danger">{error}</div></div>;
  if (!doc) return <div className="doc-inner"><p className="muted">불러오는 중…</p></div>;
  return (
    <div className="doc-inner">
      {doc.kind === 'decision' && doc.meetingId && (
        <nav className="chain" aria-label="연결된 기록">
          <button className="link-btn" onClick={() => onOpenMeeting(doc.meetingId!)}>
            <Icon name="chat" sm />
            회의
          </button>
          <Icon name="chev" sm />
          <span>
            <Icon name="gavel" sm />
            {t('doc.decision')}
          </span>
          <Icon name="chev" sm />
          <button className="link-btn" onClick={() => onOpenApproval(doc.meetingId!)}>
            <Icon name="check" sm />
            {t('ap.decision')}: {t(STATUS_TERM[doc.status ?? 'pending'] ?? 'pending')}
          </button>
        </nav>
      )}
      <div className="meta doc-meta">
        <span>{doc.kind === 'report' ? doc.author : `${doc.author} · ${t(KIND[doc.kind].label)}`}</span>
        <span className="sep" />
        <span>
          {mmdd(doc.at)} {hhmm(doc.at)}
        </span>
        {!isPreview && !doc.missing && (
          <>
            <span className="sep" />
            <button className="link-btn" onClick={() => void api.revealDoc(doc.id)}>
              파일 위치 열기
            </button>
          </>
        )}
      </div>
      {toc.length >= 4 && (
        <div className="doc-toc-bar">
          <select
            className="text doc-toc"
            value=""
            aria-label="제목으로 이동"
            onChange={(e) => document.getElementById(`doc-h-${e.target.value}`)?.scrollIntoView({ block: 'start' })}
          >
            <option value="">제목으로 이동 ({toc.length})</option>
            {toc.map((h) => (
              <option key={h.at} value={h.at}>
                {h.level === 3 ? '　· ' : ''}
                {h.title}
              </option>
            ))}
          </select>
        </div>
      )}
      {doc.missing ? <div className="banner danger">원본 파일을 찾을 수 없습니다. 회의 기록(events.jsonl)은 회의실에서 볼 수 있습니다.</div> : <Markdown text={doc.markdown} anchors="doc-h" />}
    </div>
  );
}

const fmt = (n: number) => n.toLocaleString('ko-KR');
const minutes = (ms: number) => (ms >= 3_600_000 ? `${Math.floor(ms / 3_600_000)}시간 ${Math.round((ms % 3_600_000) / 60_000)}분` : `${Math.round(ms / 60_000)}분`);

function UsageDoc() {
  const [u, setU] = useState<UsageReport | null>(null);
  useEffect(() => {
    void api.usageSummary().then(setU);
  }, []);
  if (!u) return <div className="doc-inner"><p className="muted">계산 중…</p></div>;
  const max = Math.max(1, ...u.rows.map((r) => r.calls));
  const stages = Object.entries(u.stages).sort((a, b) => b[1] - a[1]);
  return (
    <div className="doc-inner">
      <h1>AI 사용량</h1>
      <div className="meta doc-meta">
        <span>회의 {u.meetings}건</span>
        <span className="sep" />
        <span>호출 {fmt(u.calls)}회{u.failed ? ` (실패 ${u.failed})` : ''}</span>
        <span className="sep" />
        <span>AI 작업 시간 {minutes(u.ms)}</span>
        <span className="sep" />
        <span>출력 토큰 {fmt(u.outputTokens)}</span>
      </div>
      {u.rows.length ? (
        <div className="table-scroll">
          <table className="usage-table">
            <thead>
              <tr>
                <th>AI</th>
                <th>자리</th>
                <th className="n">호출</th>
                <th className="n">실패</th>
                <th className="n">출력 토큰</th>
                <th className="n">시간</th>
                <th>비중</th>
                <th>구독 한도</th>
              </tr>
            </thead>
            <tbody>
              {u.rows.map((r) => {
                const a = avatarOf(r.kind, false);
                return (
                  <tr key={r.key}>
                    <td>
                      <span className={`avatar xs ${a.cls}`}>{a.initials}</span> {r.kind} <span className="muted">{r.model}</span>
                    </td>
                    <td>{r.seats.join('·')}</td>
                    <td className="n">{fmt(r.calls)}</td>
                    <td className="n">{r.failed || '—'}</td>
                    <td className="n">{fmt(r.outputTokens)}</td>
                    <td className="n">{minutes(r.ms)}</td>
                    <td>
                      <div className="bar" aria-label={`${Math.round((r.calls / u.calls) * 100)}%`}>
                        <i style={{ width: `${(r.calls / max) * 100}%` }} />
                      </div>
                    </td>
                    <td className="muted">한도 정보 없음</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">아직 회의 기록이 없습니다.</p>
      )}
      <p className="muted usage-note">
        단계별 호출: {stages.map(([k, n]) => `${k} ${n}`).join(' · ') || '—'}
        {u.planCalls ? ` · 자율 모드 안건 찾기 ${u.planCalls}회 (회의 밖이라 위 표에는 없음)` : ''}
      </p>
      <p className="muted usage-note">
        구독 한도는 각 서비스가 알려주지 않아 표시하지 않습니다. 입력 토큰은 Claude가 캐시를 써서 실제보다 작게 기록되므로 출력 토큰만 셉니다.
        {u.costUsd > 0 ? ` 참고로 Claude가 알려준 API 요금 환산은 $${u.costUsd.toFixed(2)}입니다 (구독은 따로 청구되지 않음).` : ''}
      </p>
    </div>
  );
}
