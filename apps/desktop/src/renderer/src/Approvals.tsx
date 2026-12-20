import { useEffect, useMemo, useRef, useState } from 'react';
import { COMMENT_PHRASES, remindPresets, togglePhrase, toLocalInput, UNDO_MS } from '../../shared/approval.ts';
import { buildView, personById, type MeetingView } from '../../shared/meetingState.ts';
import { undoImpact } from '../../shared/tickets.ts';
import type { ApprovalRequest, MeetingEvent, MeetingSummary } from '../../shared/types.ts';
import { api } from './api.ts';
import { Markdown } from './Markdown.tsx';
import { CodeChange } from './TaskDetail.tsx';
import { hhmm, Icon, mmdd, onListKeys, useT } from './ui.tsx';

const PENDING: MeetingSummary['status'][] = ['pending', 'held'];
const HANDLED: MeetingSummary['status'][] = ['approved', 'changes', 'rejected'];
const DECISION_LABEL: Record<string, string> = { approved: 'approve', changes: 'revise', rejected: 'reject', held: 'hold' };

/** "12분째", "3시간째", "2일째" */
function waited(from?: string, now = Date.now()): string {
  if (!from) return '';
  const m = Math.max(0, Math.floor((now - new Date(from).getTime()) / 60_000));
  if (m < 60) return `${m}분째`;
  if (m < 60 * 24) return `${Math.floor(m / 60)}시간째`;
  return `${Math.floor(m / 1440)}일째`;
}

const when = (iso?: string) => (iso ? `${mmdd(iso)} ${hhmm(iso)}` : '');


export function Approvals({
  list,
  target,
  onChanged,
  onOpenMeeting,
}: {
  list: MeetingSummary[];
  /** 알림·회의의 "결재하기"로 열 건 (n: 같은 건을 다시 열어도 다시 고르게 하는 표식) */
  target: { id: string; n: number } | null;
  onChanged: () => Promise<void>;
  onOpenMeeting: (id: string) => void;
}) {
  const t = useT();
  const pending = list.filter((m) => PENDING.includes(m.status));
  const handled = list.filter((m) => HANDLED.includes(m.status));
  const [tab, setTab] = useState<'pending' | 'handled'>('pending');
  const [selected, setSelected] = useState<string | null>(target?.id ?? null);
  const listRef = useRef(list);
  listRef.current = list;

  // 알림·회의에서 "결재하기"로 열면 그 건을 고른다 (처리된 건이면 처리됨 탭으로).
  // 여는 요청마다 한 번만: 목록이 새로 고쳐져도 대표가 옮겨 고른 줄을 되돌리지 않는다.
  useEffect(() => {
    if (!target) return;
    setSelected(target.id);
    const m = listRef.current.find((x) => x.id === target.id);
    setTab(m && HANDLED.includes(m.status) ? 'handled' : 'pending');
  }, [target]);

  // 대기는 보류가 아래, 그 안에서 오래 기다린 순 · 처리됨은 최근 결재 순
  const shown = useMemo(() => {
    if (tab === 'handled') return [...handled].sort((a, b) => (b.approval?.at ?? '').localeCompare(a.approval?.at ?? ''));
    return [...pending].sort((a, b) => Number(a.status === 'held') - Number(b.status === 'held') || (a.endedAt ?? '').localeCompare(b.endedAt ?? ''));
  }, [tab, pending, handled]);

  useEffect(() => {
    if (selected && shown.some((m) => m.id === selected)) return;
    // 열어 달라고 한 건이 아직 목록에 안 올라왔으면 (막 끝난 회의) 첫 줄로 바꾸지 않고 기다린다
    if (selected && selected === target?.id && !list.some((m) => m.id === selected)) return;
    setSelected(shown[0]?.id ?? null);
  }, [shown, selected, target, list]);

  const current = list.find((m) => m.id === selected);
  /** 결재하면 처리됨 탭에서 그 건을 그대로 보여준다 (취소 버튼이 바로 보이게). 보류·취소는 대기 탭. */
  const onDecided = async (id: string, to: 'pending' | 'handled') => {
    await onChanged();
    setTab(to);
    setSelected(id);
  };
  const live = list.find((m) => m.status === 'live');
  /** 처리한 뒤 바로 넘어갈 다음 결재 (보류 아닌 대기 중 가장 오래 기다린 것) */
  const waiting = pending.filter((m) => m.status === 'pending').sort((a, b) => (a.endedAt ?? '').localeCompare(b.endedAt ?? ''));
  const goNext = (id: string) => {
    setTab('pending');
    setSelected(id);
  };

  return (
    <section className="screen screen-approvals active" aria-label={t('nav.approvals')}>
      <aside className="list">
        <div className="list-head">
          <h2>{t('nav.approvals')}</h2>
        </div>
        <div className="tabs" role="tablist">
          <button className="tab" role="tab" aria-selected={tab === 'pending'} onClick={() => setTab('pending')}>
            <span>{t('pending')}</span>
            {pending.filter((m) => m.status === 'pending').length > 0 && <span className="badge count">{pending.filter((m) => m.status === 'pending').length}</span>}
          </button>
          <button className="tab" role="tab" aria-selected={tab === 'handled'} onClick={() => setTab('handled')}>
            <span>{t('handled')}</span>
          </button>
        </div>
        <div className="list-body ap-list" onKeyDown={onListKeys}>
          {shown.map((m) => (
            <button key={m.id} className={`row ap-row${m.status === 'held' ? ' held' : ''}`} aria-selected={selected === m.id} onClick={() => setSelected(m.id)}>
              <span className="ap-kind">
                <Icon name={m.status === 'held' ? 'clock' : 'gavel'} />
              </span>
              <span className="ap-row-text">
                <span className="row-top">
                  {m.status === 'held' ? <span className="tag outline">{t('hold')}</span> : tab === 'handled' ? <DecisionTag status={m.status} /> : <span className="tag">{m.mode === 'task' ? '맡긴 일 결과' : t('kind.conclusion')}</span>}
                  <span className="row-sub ap-when">
                    {m.status === 'held' ? `${when(m.approval?.remindAt)} 다시 알림` : tab === 'handled' ? when(m.approval?.at) : `${waited(m.endedAt)} 대기`}
                  </span>
                </span>
                <span className="row-title">{m.topic}</span>
                <span className="row-sub">
                  {m.adopted ? `${t('adopted')} ${m.adopted}` : '채택 없음'}
                  {m.origin === 'autopilot' ? ' · 자율 모드' : ''}
                  {m.revisionOf ? ' · 재회의' : ''}
                </span>
              </span>
            </button>
          ))}
          {!shown.length && (
            <p className="muted ap-empty-note">{tab === 'pending' ? t('ap.none') : t('ap.none.handled')}</p>
          )}
        </div>
      </aside>

      {current ? (
        <ApprovalDetail key={current.id} m={current} list={list} onDecided={onDecided} onOpenMeeting={onOpenMeeting} next={waiting[0]} remaining={waiting.length} onNext={goNext} />
      ) : (
        <div className="empty">
          <Icon name="inbox" />
          <h1>{t('ap.none')}</h1>
          <p>{live ? `진행 중인 회의: ${live.topic}. 끝나면 결론이 여기로 옵니다.` : '회의가 끝나면 의장의 결론이 여기로 옵니다.'}</p>
        </div>
      )}
    </section>
  );
}

function DecisionTag({ status }: { status: MeetingSummary['status'] }) {
  const t = useT();
  const cls = status === 'approved' ? 'ok' : status === 'rejected' ? 'danger' : 'warn';
  return <span className={`tag ${cls}`}>{t(DECISION_LABEL[status] ?? 'pending')}</span>;
}

function ApprovalDetail({
  m,
  list,
  onDecided,
  onOpenMeeting,
  next,
  remaining = 0,
  onNext,
}: {
  m: MeetingSummary;
  list: MeetingSummary[];
  onDecided: (id: string, to: 'pending' | 'handled') => Promise<void>;
  onOpenMeeting: (id: string) => void;
  /** 처리됨 화면에서 넘어갈 다음 대기 건과 남은 수 */
  next?: MeetingSummary;
  remaining?: number;
  onNext?: (id: string) => void;
}) {
  const t = useT();
  const [events, setEvents] = useState<MeetingEvent[]>([]);
  const [doc, setDoc] = useState('');
  const [form, setForm] = useState<null | 'changes' | 'rejected' | 'held'>(null);
  const [comment, setComment] = useState('');
  const [remind, setRemind] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let gone = false;
    void api.meetingEvents(m.id).then((ev) => !gone && setEvents(ev));
    void api.decisionDoc(m.id).then((d) => !gone && setDoc(d));
    return () => {
      gone = true;
    };
  }, [m.id, m.status]);

  const v: MeetingView = useMemo(() => buildView(events), [events]);
  const verdict = v.verdict;
  const options = verdict?.options ?? [];
  const total = (o: (typeof options)[number]) => Object.values(o.scores ?? {}).reduce((a, b) => a + (Number(b) || 0), 0);
  const adoptedOpt = options.find((o) => o.id === verdict?.adopted);
  const authorOf = (label: string) => {
    const id = Object.entries(v.labels).find(([, l]) => l === label)?.[0];
    return id ? personById(v, id)?.name : undefined;
  };
  const isPending = m.status === 'pending' || m.status === 'held';
  const canUndo = !isPending && m.approval && Date.now() - new Date(m.approval.at).getTime() < UNDO_MS;
  // 승인을 취소하면 업무가 어떻게 되는지 누르기 전에 보인다
  const [impact, setImpact] = useState<{ cancel: number; keep: number } | null>(null);
  useEffect(() => {
    if (m.status !== 'approved') return setImpact(null);
    let gone = false;
    void api.listTickets().then((ts) => !gone && setImpact(undoImpact(ts, m.id)));
    return () => {
      gone = true;
    };
  }, [m.id, m.status]);
  const followUp = m.approval?.followUpId ? list.find((x) => x.id === m.approval!.followUpId) : undefined;
  const original = m.revisionOf ? list.find((x) => x.id === m.revisionOf) : undefined;

  const send = async (r: ApprovalRequest) => {
    setBusy(true);
    setError('');
    try {
      await api.decide(m.id, r);
      setForm(null);
      setComment('');
      await onDecided(m.id, r.decision === 'held' ? 'pending' : 'handled');
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e));
    } finally {
      setBusy(false);
    }
  };
  const undoIt = async () => {
    setBusy(true);
    setError('');
    try {
      await api.undoDecision(m.id);
      await onDecided(m.id, 'pending');
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ap-detail">
      <header className="head">
        <div>
          <h1>{m.topic}</h1>
          <div className="meta">
            <span className="tag">{m.mode === 'task' ? '맡긴 일 결과' : t('kind.conclusion')}</span>
            <span>
              {t('submitter')}: {t('chair')} {v.chair?.name}
            </span>
            <span className="sep" />
            <span>{when(m.endedAt)}</span>
            {m.origin === 'autopilot' && (
              <>
                <span className="sep" />
                <span>자율 모드가 연 회의</span>
              </>
            )}
          </div>
        </div>
      </header>

      <div className="ap-body">
        <div>
          <p className="summary-line">{verdict?.conclusion ? clip(verdict.conclusion, 260) : '(의장이 결론을 내지 않았습니다)'}</p>
          <div className="meta ap-facts">
            <span>
              {t('adopted')} {verdict?.adopted ?? '-'}
              {adoptedOpt ? ` · ${total(adoptedOpt)} / 50점` : ''}
            </span>
            <span className="sep" />
            <span>
              {v.rounds.length} / {v.maxRounds}라운드
            </span>
            <span className="sep" />
            <span>
              {t('calls')} {v.calls}회
            </span>
          </div>
        </div>

        {(verdict?.unverified?.length ?? 0) > 0 && (
          <div className="risk-line">
            <Icon name="alert" sm />
            <span>
              <b>{t('main.risk')}:</b> 의장이 직접 확인하지 못한 근거가 {verdict!.unverified!.length}개 있습니다. 결정 문서의 "근거 확인"을 보세요.
            </span>
          </div>
        )}
        {original && (
          <div className="waiting-on soft">
            <Icon name="undo" sm />
            <span>
              수정 요청으로 다시 연 회의입니다 — 원래 회의: {original.topic}
            </span>
          </div>
        )}

        {!isPending && m.approval && (
          <dl className="kv">
            <dt>{t('ap.decision')}</dt>
            <dd>
              <DecisionTag status={m.status} /> {when(m.approval.at)}
            </dd>
            {m.approval.comment && (
              <>
                <dt>의견</dt>
                <dd>{m.approval.comment}</dd>
              </>
            )}
            {m.approval.followUpId && (
              <>
                <dt>재회의</dt>
                <dd>
                  <button className="link-btn" onClick={() => onOpenMeeting(m.approval!.followUpId!)}>
                    {followUp ? `${followUp.topic} (${followUp.status === 'live' ? '진행 중' : '열기'})` : '재회의 열기'}
                  </button>
                </dd>
              </>
            )}
          </dl>
        )}

        {options.length > 0 && (
          <div>
            <div className="section-title">{t('scorecard')}</div>
            <div className="table-scroll">
            <table className="score-table">
              <thead>
                <tr>
                  <th>안</th>
                  {Object.keys(options[0]!.scores ?? {}).map((k) => (
                    <th key={k}>{k}</th>
                  ))}
                  <th>합계</th>
                </tr>
              </thead>
              <tbody>
                {options.map((o) => (
                  <tr key={o.id} className={o.id === verdict?.adopted ? 'win' : undefined}>
                    <td>
                      {o.id}안{authorOf(o.id) ? ` · ${authorOf(o.id)}` : ''}
                    </td>
                    {Object.values(o.scores ?? {}).map((s, i) => (
                      <td key={i}>{String(s)}</td>
                    ))}
                    <td className="total">{total(o)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        )}

        {verdict?.strongest_dissent && (
          <div>
            <div className="section-title">{m.mode === 'task' ? '남은 문제' : t('dissent')}</div>
            <p className="ap-dissent">{verdict.strongest_dissent}</p>
          </div>
        )}

        {v.task?.code?.files && v.task.code.files.length > 0 && (
          <div>
            <div className="section-title">바뀐 코드 — 승인하면 작업 브랜치 {v.task.code.branch}를 지금 브랜치에 병합 (push 안 함)</div>
            <CodeChange code={{ files: v.task.code.files, diff: v.task.rounds.flatMap((r) => r.results).findLast((r) => r.code)?.code?.diff ?? '' }} />
          </div>
        )}
        {(verdict?.todo_draft?.length ?? 0) > 0 && (
          <details className="expand">
            <summary>
              <Icon name="chev" sm />
              <span>{m.mode === 'task' ? '대표가 할 일 (승인하면 업무 보드로)' : t('todo')}</span>
              <small>{verdict!.todo_draft!.length}개</small>
            </summary>
            <div className="expand-body">
              <ol>
                {verdict!.todo_draft!.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ol>
            </div>
          </details>
        )}
        <details className="expand">
          <summary>
            <Icon name="chev" sm />
            <span>{t('decision.full')}</span>
            <small>decision.md</small>
          </summary>
          <div className="expand-body">
            {doc ? (
              <div className="ap-doc">
                <Markdown text={doc} />
              </div>
            ) : (
              <p className="muted">(결정 문서를 읽지 못했습니다)</p>
            )}
          </div>
        </details>
        <button className="btn ghost ap-minutes" onClick={() => onOpenMeeting(m.id)}>
          <Icon name="chat" sm />
          {t('minutes')} 보기 (회의실)
        </button>
      </div>

      <footer className="decide">
        {error && <div className="banner danger decide-error">{error}</div>}
        {form && (
          <div className="decide-form" onKeyDown={(e) => e.key === 'Escape' && setForm(null)}>
            {form === 'held' ? (
              <>
                <span className="field-label">다시 알림</span>
                <div className="inline">
                  {remindPresets().map((p) => (
                    <button key={p.label} className="btn sm" disabled={busy} onClick={() => void send({ decision: 'held', remindAt: p.at.toISOString() })} title={`${when(p.at.toISOString())}에 다시 알림`}>
                      {p.label}
                      <small className="muted">{when(p.at.toISOString())}</small>
                    </button>
                  ))}
                  <input className="text" type="datetime-local" value={remind} min={toLocalInput(new Date())} onChange={(e) => setRemind(e.target.value)} aria-label="다시 알림 시각 직접 고르기" />
                  <button className="btn sm" disabled={busy || !remind || new Date(remind).getTime() <= Date.now()} title={remind && new Date(remind).getTime() <= Date.now() ? '이미 지난 시각입니다' : undefined} onClick={() => void send({ decision: 'held', remindAt: new Date(remind).toISOString() })}>
                    이 시각에
                  </button>
                  <button className="btn sm ghost" onClick={() => setForm(null)}>
                    취소
                  </button>
                </div>
              </>
            ) : (
              <>
                <label className="field">
                  <span className="field-label">{form === 'changes' ? '무엇을 고칠지 (같은 직원들이 이 의견과 이전 결론을 받아 다시 회의합니다)' : '반려 사유'}</span>
                  <textarea
                    className="text"
                    rows={3}
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    onKeyDown={(e) => {
                      // Ctrl+Enter로 바로 보내기 (한글 조합 중에는 보내지 않는다)
                      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing && comment.trim() && !busy) {
                        e.preventDefault();
                        void send({ decision: form, comment });
                      }
                    }}
                    autoFocus
                  />
                </label>
                <div className="phrase-chips" aria-label="자주 쓰는 문구">
                  {COMMENT_PHRASES[form].map((ph) => (
                    <button key={ph} type="button" className="chip" aria-pressed={comment.includes(ph)} onClick={() => setComment((c) => togglePhrase(c, ph))}>
                      {ph}
                    </button>
                  ))}
                </div>
                <div className="inline">
                  <button className={`btn sm ${form === 'rejected' ? 'danger' : 'primary'}`} disabled={busy || !comment.trim()} onClick={() => void send({ decision: form, comment })}>
                    {form === 'changes' ? '수정 요청 보내기' : '반려하기'}
                    <kbd>Ctrl+Enter</kbd>
                  </button>
                  <button className="btn sm ghost" onClick={() => setForm(null)}>
                    취소
                  </button>
                </div>
              </>
            )}
          </div>
        )}
        {isPending ? (
          <>
            <button className="btn primary" disabled={busy} onClick={() => void send({ decision: 'approved' })}>
              <Icon name="check" sm />
              {t('approve')}
            </button>
            <button className="btn" disabled={busy} aria-pressed={form === 'changes'} onClick={() => setForm(form === 'changes' ? null : 'changes')}>
              <Icon name="undo" sm />
              {t('revise')}
            </button>
            <button className="btn danger" disabled={busy} aria-pressed={form === 'rejected'} onClick={() => setForm(form === 'rejected' ? null : 'rejected')}>
              <Icon name="x" sm />
              {t('reject')}
            </button>
            <button className="btn ghost" disabled={busy} aria-pressed={form === 'held'} onClick={() => setForm(form === 'held' ? null : 'held')}>
              <Icon name="clock" sm />
              {t('hold')}
              <Icon name="down" sm />
            </button>
            <span className="spacer" />
            <span className="decide-note">{t('ap.approve.note')}</span>
          </>
        ) : (
          <>
            {/* 승인 버튼이 있던 자리: 여러 건을 연달아 처리 */}
            {next && onNext && (
              <button className="btn primary" disabled={busy} onClick={() => onNext(next.id)} title={next.topic}>
                다음 결재
                <span className="badge soft">{remaining}건 남음</span>
                <Icon name="chev" sm />
              </button>
            )}
            {canUndo && (
              <button className="btn" disabled={busy} onClick={() => void undoIt()}>
                <Icon name="undo" sm />
                {t('ap.undo')}
              </button>
            )}
            <span className="spacer" />
            <span className="decide-note">
              {canUndo ? t('ap.undo.note') : t('ap.handled.note')}
              {canUndo && m.status === 'changes' && (
                <>
                  <br />
                  {followUp?.status === 'live' ? '취소하면 진행 중인 재회의도 멈추고, 이 건은 다시 결재 대기로 돌아갑니다' : '취소하면 이 건은 다시 결재 대기로 돌아갑니다 · 끝난 재회의 결과는 따로 남습니다'}
                </>
              )}
              {canUndo && m.status === 'rejected' && (
                <>
                  <br />
                  취소하면 반려가 없던 일이 되고 다시 결재 대기로 돌아갑니다
                </>
              )}
              {canUndo && m.approval?.merged && (
                <>
                  <br />
                  취소하면 병합한 코드를 지우지 않고, 그 내용을 되돌리는 새 커밋을 만듭니다
                </>
              )}
              {canUndo && impact && impact.cancel + impact.keep > 0 && (
                <>
                  <br />
                  취소하면 시작 전 업무 {impact.cancel}건도 함께 취소됩니다{impact.keep ? ` · 이미 손댄 ${impact.keep}건은 그대로 남습니다` : ''}
                </>
              )}
            </span>
          </>
        )}
      </footer>
    </div>
  );
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n).trimEnd()}…` : s);
