import { useEffect, useMemo, useState } from 'react';
import { IMPLEMENTER_KINDS } from '../../shared/companyDefaults.ts';
import type { Company, Staff, Ticket, TicketAction } from '../../shared/types.ts';
import { api } from './api.ts';
import { hhmm, Icon, mmdd, onBoardKeys, useT } from './ui.tsx';
import { Markdown } from './Markdown.tsx';

const DONE_SHOWN = 5;

export function Board({
  company,
  pendingApprovals,
  onOpenMeeting,
  onOpenApprovals,
}: {
  company: Company;
  /** 결재 대기 중인 회의 결론 수 (업무가 없을 때 결재함으로 안내) */
  pendingApprovals: number;
  onOpenMeeting: (id: string) => void;
  onOpenApprovals: () => void;
}) {
  const t = useT();
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [topic, setTopic] = useState('');
  const [person, setPerson] = useState('');
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');
  const [allDone, setAllDone] = useState(false);

  useEffect(() => {
    void api.listTickets().then(setTickets);
    // AI 구현이 단계를 넘어갈 때마다 다시 읽는다
    const off = api.onTicketsChanged(() => void api.listTickets().then(setTickets));
    return () => {
      off();
    };
  }, []);

  /** 구현 단계 (맡기기·중단·병합·버리기) */
  const work = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setError('');
    try {
      await fn();
      setTickets(await api.listTickets());
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e));
      return false;
    }
  };
  const busyWork = (tickets ?? []).find((x) => x.work?.state === 'running' || x.work?.state === 'reviewing');

  const act = async (a: TicketAction): Promise<boolean> => {
    setError('');
    try {
      setTickets(await api.actOnTicket(a));
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e));
      return false;
    }
  };

  const live = (tickets ?? []).filter((x) => x.status !== 'cancelled');
  const topics = [...new Set(live.map((x) => x.topic).filter((x): x is string => Boolean(x)))];
  const shown = live.filter((x) => (!topic || x.topic === topic) && (!person || x.assignee === person || x.reviewer === person));
  const todo = shown.filter((x) => x.status === 'todo').sort((a, b) => a.order - b.order);
  const doing = shown.filter((x) => x.status === 'doing');
  const review = shown.filter((x) => x.status === 'review');
  const done = shown.filter((x) => x.status === 'done').sort((a, b) => (b.doneAt ?? '').localeCompare(a.doneAt ?? ''));
  // 우선순위 번호는 필터와 상관없이 전체 대기 순서
  const prio = useMemo(() => new Map(live.filter((x) => x.status === 'todo').sort((a, b) => a.order - b.order).map((x, i) => [x.id, i + 1])), [live]);
  const current = live.find((x) => x.id === selected);
  const staff = company.staff.filter((s) => s.role !== 'chair');

  const add = async () => {
    if (await act({ type: 'add', title })) {
      setTitle('');
      setAdding(false);
    }
  };

  return (
    <section className={`screen screen-board active${current ? ' board-open' : ''}`} aria-label={t('nav.board')}>
      <div className="board-main">
        <header className="head">
          <div>
            <h1>{t('nav.board')}</h1>
            <div className="meta">
              <span>안건 {topics.length}개</span>
              <span className="sep" />
              <span>
                {t('task')} {live.length}개
              </span>
              <span className="sep" />
              <span>{busyWork ? `AI 구현 중: ${busyWork.id} (${busyWork.work!.state === 'running' ? '담당 작업' : '리뷰'})` : '담당·리뷰어를 정하고 "AI에게 구현 맡기기"를 누르면 AI가 작업 폴더에서 고칩니다'}</span>
            </div>
          </div>
        </header>
        <div className="filters">
          <select className="text" value={topic} onChange={(e) => setTopic(e.target.value)} aria-label="안건">
            <option value="">모든 안건</option>
            {topics.map((x) => (
              <option key={x} value={x}>
                {x.length > 40 ? `${x.slice(0, 40)}…` : x}
              </option>
            ))}
          </select>
          <select className="text" value={person} onChange={(e) => setPerson(e.target.value)} aria-label="담당">
            <option value="">모든 직원</option>
            {staff.map((s) => (
              <option key={s.name} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>
          {error && <div className="banner danger board-error">{error}</div>}
        </div>

        {tickets && !live.length ? (
          <div className="empty">
            <Icon name="board" />
            <h1>아직 배정된 업무가 없습니다</h1>
            <p>회의 결론을 승인하면 의장이 쓴 할 일 초안이 여기 대기 업무로 들어옵니다. 직접 추가할 수도 있습니다.</p>
            <div className="inline">
              {pendingApprovals > 0 && (
                <button className="btn primary" onClick={onOpenApprovals}>
                  <Icon name="inbox" sm />
                  {t('pending')} {pendingApprovals}건 보기
                </button>
              )}
              <button className="btn" onClick={() => setAdding(true)}>
                <Icon name="plus" sm />
                업무 직접 추가
              </button>
            </div>
            {adding && <AddForm title={title} onTitle={setTitle} onAdd={() => void add()} onCancel={() => setAdding(false)} />}
          </div>
        ) : (
          <div className="columns" onKeyDown={onBoardKeys}>
            <div className="col">
              <div className="col-head">
                <span>{t('col.todo')}</span>
                <span className="count">{todo.length}</span>
                <button className="icon-btn" title="업무 추가" aria-label="업무 추가" onClick={() => setAdding((v) => !v)}>
                  <Icon name="plus" sm />
                </button>
              </div>
              {adding && <AddForm title={title} onTitle={setTitle} onAdd={() => void add()} onCancel={() => setAdding(false)} />}
              {todo.map((x) => (
                <Card key={x.id} x={x} prio={prio.get(x.id)} selected={selected === x.id} onPick={() => setSelected(x.id)} />
              ))}
            </div>
            <div className="col">
              <div className="col-head">
                <span>{t('col.doing')}</span>
                <span className="count">{doing.length}</span>
              </div>
              {doing.map((x) => (
                <Card key={x.id} x={x} selected={selected === x.id} onPick={() => setSelected(x.id)} />
              ))}
              {!doing.length && <p className="col-note">AI가 작업 폴더에서 고치는 업무가 여기에 옵니다.</p>}
            </div>
            <div className="col">
              <div className="col-head">
                <span>{t('col.review')}</span>
                <span className="count">{review.length}</span>
              </div>
              {review.map((x) => (
                <Card key={x.id} x={x} selected={selected === x.id} onPick={() => setSelected(x.id)} />
              ))}
              {!review.length && <p className="col-note">리뷰어가 확인할 업무가 여기에 옵니다.</p>}
            </div>
            <div className="col">
              <div className="col-head">
                <span>{t('col.done')}</span>
                <span className="count">{done.length}</span>
              </div>
              {(allDone ? done : done.slice(0, DONE_SHOWN)).map((x) => (
                <Card key={x.id} x={x} selected={selected === x.id} onPick={() => setSelected(x.id)} />
              ))}
              {done.length > DONE_SHOWN && (
                <button className="more-link" onClick={() => setAllDone((v) => !v)}>
                  {allDone ? '최근 것만 보기' : `이전 완료 ${done.length - DONE_SHOWN}개 더 보기`}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 업무를 고르면 오른쪽에 상세가 열린다 (보드는 계속 보임) */}
      {current && (
        <aside
          className="ticket"
          aria-label="업무 상세"
          onKeyDown={(e) => {
            // Esc로 닫고, 키보드로 쓰던 사람이 길을 잃지 않게 그 카드로 돌아간다
            if (e.key !== 'Escape') return;
            const id = current.id;
            setSelected(null);
            requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-ticket="${id}"]`)?.focus());
          }}
        >
          <TicketPanel
            key={current.id}
            x={current}
            prio={prio.get(current.id)}
            staff={staff.map((s) => s.name)}
            onAct={act}
            onClose={() => setSelected(null)}
            onOpenMeeting={onOpenMeeting}
            workSection={<WorkSection x={current} staff={staff} busy={busyWork && busyWork.id !== current.id ? busyWork.id : undefined} onWork={work} />}
          />
        </aside>
      )}
    </section>
  );
}

function AddForm({ title, onTitle, onAdd, onCancel }: { title: string; onTitle: (s: string) => void; onAdd: () => void; onCancel: () => void }) {
  return (
    <div className="add-form">
      <input
        className="text"
        value={title}
        maxLength={300}
        autoFocus
        placeholder="업무 제목 (Enter로 추가)"
        aria-label="새 업무 제목"
        onChange={(e) => onTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) onAdd();
          if (e.key === 'Escape') onCancel();
        }}
      />
      <div className="inline">
        <button className="btn sm primary" disabled={!title.trim()} onClick={onAdd}>
          추가
        </button>
        <button className="btn sm ghost" onClick={onCancel}>
          취소
        </button>
      </div>
    </div>
  );
}

function Card({ x, prio, selected, onPick }: { x: Ticket; prio?: number; selected: boolean; onPick: () => void }) {
  const t = useT();
  return (
    <button className={`card${x.status === 'done' ? ' done' : ''}${x.stopped ? ' stopped' : ''}`} aria-selected={selected} onClick={onPick} data-ticket={x.id}>
      <span className="card-id">
        {x.id}
        {prio ? ` · ${t('prio')} ${prio}` : ''}
      </span>
      <span className="card-title">{x.title}</span>
      {x.stopped && <span className="tag">대표가 중단</span>}
      <span className="card-foot">
        <span className="names">
          {x.status === 'done' ? `${x.assignee ?? '대표'} · ${mmdd(x.doneAt)}` : x.assignee ? `${x.assignee}${x.reviewer ? ` · ${t('reviewer.short')} ${x.reviewer}` : ''}` : '배정 전'}
        </span>
      </span>
    </button>
  );
}

function TicketPanel({
  x,
  prio,
  staff,
  onAct,
  onClose,
  onOpenMeeting,
  workSection,
}: {
  x: Ticket;
  prio?: number;
  staff: string[];
  onAct: (a: TicketAction) => Promise<boolean>;
  onClose: () => void;
  onOpenMeeting: (id: string) => void;
  workSection?: React.ReactNode;
}) {
  const t = useT();
  const [note, setNote] = useState('');
  const [completing, setCompleting] = useState(false);
  const status = { todo: t('col.todo'), doing: t('col.doing'), review: t('col.review'), done: t('col.done'), cancelled: '취소' }[x.status];
  // AI가 작업 중이거나 병합 결재를 기다리면 손으로 바꾸는 단추는 숨긴다 (작업 폴더와 어긋나지 않게)
  const aiBusy = x.work?.state === 'running' || x.work?.state === 'reviewing' || x.work?.state === 'ready';
  return (
    <>
      <div className="ticket-head">
        <div className="inline ticket-top">
          <span className="card-id">
            {x.id}
            {prio ? ` · ${t('prio')} ${prio}` : ''}
          </span>
          <button className="icon-btn" title="닫기" aria-label="닫기" onClick={onClose}>
            <Icon name="x" />
          </button>
        </div>
        <h2>{x.title}</h2>
        <div className="inline">
          <span className={`tag ${x.status === 'done' ? 'ok' : ''}`}>{status}</span>
          {x.stopped && <span className="tag warn">대표가 중단</span>}
          <span className="tag outline">{x.by === 'approval' ? '승인된 결정의 할 일' : '대표가 추가'}</span>
        </div>
      </div>
      <div className="ticket-body">
        {workSection}

        {x.meetingId && (
          <p className="ticket-source">
            출처:{' '}
            <button className="link-btn" onClick={() => onOpenMeeting(x.meetingId!)}>
              {x.topic ? (x.topic.length > 60 ? `${x.topic.slice(0, 60)}…` : x.topic) : '회의'}
            </button>
          </p>
        )}

        {x.status !== 'done' && x.status !== 'cancelled' && !aiBusy && (
          <div className="ticket-assign">
            <label className="field">
              <span className="field-label">{t('assignee')}</span>
              <select className="text" value={x.assignee ?? ''} onChange={(e) => void onAct({ type: 'assign', id: x.id, assignee: e.target.value || undefined, reviewer: x.reviewer })}>
                <option value="">미정</option>
                {staff.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field-label">{t('reviewer')}</span>
              <select className="text" value={x.reviewer ?? ''} onChange={(e) => void onAct({ type: 'assign', id: x.id, assignee: x.assignee, reviewer: e.target.value || undefined })}>
                <option value="">미정</option>
                {staff.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        {(x.assignee || x.reviewer) && (x.status === 'done' || x.status === 'cancelled' || aiBusy) && (
          <p className="muted">
            담당 {x.assignee ?? '미정'} · 리뷰 {x.reviewer ?? '미정'}
          </p>
        )}

        <div className="inline ticket-actions">
          {x.status === 'todo' && (
            <>
              <button className="btn sm" onClick={() => void onAct({ type: 'move', id: x.id, dir: 'up' })} aria-label="우선순위 올리기">
                ↑ 먼저
              </button>
              <button className="btn sm" onClick={() => void onAct({ type: 'move', id: x.id, dir: 'down' })} aria-label="우선순위 내리기">
                ↓ 나중
              </button>
            </>
          )}
          {x.status !== 'done' && x.status !== 'cancelled' && !aiBusy && (
            <>
              {x.stopped ? (
                <button className="btn sm" onClick={() => void onAct({ type: 'resume', id: x.id })}>
                  <Icon name="play" sm />
                  재개
                </button>
              ) : (
                <button className="btn sm" onClick={() => void onAct({ type: 'stop', id: x.id })}>
                  <Icon name="pause" sm />
                  중단
                </button>
              )}
              <button className="btn sm" aria-pressed={completing} onClick={() => setCompleting((v) => !v)}>
                <Icon name="check" sm />
                직접 처리함
              </button>
            </>
          )}
          {x.status === 'done' && (
            <button className="btn sm" onClick={() => void onAct({ type: 'reopen', id: x.id })}>
              <Icon name="undo" sm />
              다시 열기
            </button>
          )}
        </div>
        {completing && (
          <div
            className="add-form"
            onKeyDown={(e) => {
              // Esc는 이 칸만 닫는다 (업무 패널은 그대로)
              if (e.key === 'Escape') {
                e.stopPropagation();
                setCompleting(false);
              }
            }}
          >
            <input
              className="text"
              value={note}
              maxLength={300}
              placeholder="한 일 메모 (선택) · Enter로 완료"
              aria-label="완료 메모"
              autoFocus
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={async (e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (await onAct({ type: 'complete', id: x.id, note })) setCompleting(false);
                }
              }}
            />
            <div className="inline">
              <button
                className="btn sm primary"
                onClick={async () => {
                  if (await onAct({ type: 'complete', id: x.id, note })) setCompleting(false);
                }}
              >
                완료로 표시
              </button>
              <button className="btn sm ghost" onClick={() => setCompleting(false)}>
                취소
              </button>
            </div>
          </div>
        )}

        <div>
          <div className="section-title">
            <span>기록</span>
            <span>{x.log.length ? `${x.log.length}건` : ''}</span>
          </div>
          <ul className="ticket-log">
            <li>
              <time>
                {mmdd(x.createdAt)} {hhmm(x.createdAt)}
              </time>
              <span>{x.by === 'approval' ? '결정 승인으로 생성' : '대표가 추가'}</span>
            </li>
            {x.log.map((l, i) => (
              <li key={i}>
                <time>
                  {mmdd(l.at)} {hhmm(l.at)}
                </time>
                <span>{l.text}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </>
  );
}

const WORK_STATE: Record<string, string> = { running: '담당이 고치는 중', reviewing: '리뷰어가 검토 중', ready: '병합 결재 대기', failed: '실패', merged: '병합됨', discarded: '버림' };

/** 구현 단계: 담당 AI가 별도 작업 폴더(git worktree)에서 고치고 → 리뷰어 검토 → 대표가 병합 결재 */
function WorkSection({ x, staff, busy, onWork }: { x: Ticket; staff: Staff[]; busy?: string; onWork: (fn: () => Promise<unknown>) => Promise<boolean> }) {
  const w = x.work;
  const doer = staff.find((s) => s.name === x.assignee);
  const why =
    x.status !== 'todo' || x.stopped
      ? undefined
      : !x.assignee || !x.reviewer
        ? '담당과 리뷰어를 먼저 정하세요'
        : doer && !IMPLEMENTER_KINDS.includes(doer.kind)
          ? `지금은 Claude·Gemini·Codex 직원만 구현을 맡을 수 있습니다 (${doer.name}: ${doer.kind})`
          : busy
            ? `다른 업무(${busy})를 AI가 작업 중입니다`
            : undefined;
  const live = w?.state === 'running' || w?.state === 'reviewing';
  return (
    <section className="work" aria-label="AI 구현">
      <div className="section-title">
        <span>AI 구현</span>
        {w && <span className={`tag ${w.state === 'ready' ? 'warn' : w.state === 'merged' ? 'ok' : w.state === 'failed' ? 'danger' : ''}`}>{WORK_STATE[w.state]}</span>}
      </div>

      {x.status === 'todo' && !x.stopped && (
        <>
          <p className="help">
            담당이 원본과 떨어진 작업 폴더(브랜치 <code>ai-work/{x.id.toLowerCase()}</code>)에서만 고칩니다. 설치·삭제·push·인터넷 접속은 하지 않고(Codex는 이 폴더 안에서만 명령 실행), 원본 프로젝트는 대표님이 병합을 결재해야 바뀝니다.
          </p>
          <button className="btn sm primary" disabled={Boolean(why)} title={why} onClick={() => void onWork(() => api.startWork(x.id))}>
            <Icon name="play" sm />
            AI에게 구현 맡기기
          </button>
          {why && <p className="muted work-why">{why}</p>}
        </>
      )}

      {live && (
        <div className="work-live">
          <span className="typing" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          {w!.state === 'running' ? `${w!.implementer}이(가) 작업 폴더에서 고치는 중` : `${w!.reviewerName}이(가) 바뀐 내용을 검토하는 중`}
          <button className="btn sm ghost" onClick={() => confirm('AI 작업을 멈출까요? 작업 폴더와 작업 브랜치는 지워지고 업무는 대기로 돌아갑니다.') && void onWork(() => api.stopWork(x.id))}>
            <Icon name="stop" sm />
            중단
          </button>
        </div>
      )}

      {w?.state === 'failed' && <div className="banner danger">{w.error}</div>}

      {w?.review && w.state === 'ready' && (
        <div className={`banner stack ${w.review.ok ? 'ok' : 'warn'}`}>
          <b>{w.reviewerName} 검토: {w.review.ok ? '통과' : '고칠 점 있음'}</b> — {w.review.summary}
          {w.review.issues.length > 0 && (
            <ul>
              {w.review.issues.map((i, n) => (
                <li key={n}>{i}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {w?.files && w.files.length > 0 && (w.state === 'ready' || live) && (
        <div className="work-files">
          <span className="field-label">바뀐 파일 {w.files.length}개</span>
          <ul>
            {w.files.map((f) => (
              <li key={f.path}>
                <code>{f.path}</code> <span className="c-ok">+{f.added}</span> <span className="c-danger">−{f.removed}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {w?.report && w.state === 'ready' && (
        <details className="expand">
          <summary>
            <Icon name="chev" sm />
            <span>{w.implementer}의 작업 보고</span>
          </summary>
          <div className="expand-body ap-doc">
            <Markdown text={w.report} />
          </div>
        </details>
      )}
      {w?.diff && w.state === 'ready' && (
        <details className="expand">
          <summary>
            <Icon name="chev" sm />
            <span>바뀐 내용 (diff)</span>
          </summary>
          <div className="expand-body">
            <pre className="work-diff">{w.diff}</pre>
          </div>
        </details>
      )}

      {w?.state === 'ready' && (
        <div className="inline">
          <button className="btn sm primary" onClick={() => confirm(`작업 브랜치 ${w.branch}를 지금 프로젝트 브랜치에 병합할까요? (push는 하지 않습니다)`) && void onWork(() => api.mergeWork(x.id))}>
            <Icon name="merge" sm />
            병합 (프로젝트에 반영)
          </button>
          <button className="btn sm danger" onClick={() => confirm('AI 작업을 버릴까요? 작업 폴더와 작업 브랜치가 지워지고, 업무는 대기로 돌아갑니다.') && void onWork(() => api.discardWork(x.id))}>
            <Icon name="x" sm />
            버리기
          </button>
        </div>
      )}
      {w?.state === 'failed' && (
        <button className="btn sm" onClick={() => void onWork(() => api.discardWork(x.id))}>
          실패 기록 정리
        </button>
      )}
      {w?.state === 'merged' && w.merged && <p className="muted">병합 커밋 <code>{w.merged.slice(0, 7)}</code> · 작업 폴더와 작업 브랜치는 정리했습니다.</p>}
    </section>
  );
}
