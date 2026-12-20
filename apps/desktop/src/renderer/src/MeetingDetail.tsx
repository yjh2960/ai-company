import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  activity,
  currentRound,
  ownerCan,
  parseMention,
  personById,
  stages,
  waitingAnswers,
  type MeetingView,
  type OwnerMessage,
  type Statement,
  type StatementView,
  type Step,
} from '../../shared/meetingState.ts';
import type { MeetingSummary, OwnerAction } from '../../shared/types.ts';
import { api } from './api.ts';
import { avatarOf, Fold, hhmm, Icon, useT } from './ui.tsx';
import { summarize } from '../../shared/summary.ts';
import { TaskDetail } from './TaskDetail.tsx';

const CRITERIA = ['정확성', '실현 가능성', '비용', '위험', '근거'];

export function MeetingDetail({
  id,
  view: v,
  isLive,
  status,
  onApprove,
  onStarted,
}: {
  id: string;
  view: MeetingView;
  isLive: boolean;
  /** 목록에서 본 결재 상태 */
  status?: MeetingSummary['status'];
  onApprove: () => void;
  /** 다시 연 회의가 시작됐다 */
  onStarted: (id: string) => void;
}) {
  const t = useT();
  const bottom = useRef<HTMLDivElement>(null);
  const count = v.rounds.reduce((n, r) => n + r.statements.length + (r.board ? 1 : 0), 0) + (v.verdict ? 1 : 0) + v.owner.length;
  const [actionError, setActionError] = useState('');
  const [headFull, setHeadFull] = useState(false);
  const [pane, setPane] = useState<'convo' | 'board'>('convo');
  const act = async (a: OwnerAction): Promise<boolean> => {
    setActionError('');
    try {
      await api.controlMeeting(id, a);
      return true;
    } catch (e) {
      setActionError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e));
      return false;
    }
  };
  const can = ownerCan(v);
  // 위로 올려 읽는 중이면 새 발언이 와도 끌어내리지 않고, "최신 발언" 버튼에 개수만 쌓는다
  const atBottom = useRef(true);
  const seen = useRef(count);
  const [unseen, setUnseen] = useState(0);
  useEffect(() => {
    const added = count - seen.current;
    seen.current = count;
    // scrollIntoView가 값을 돌려주는 브라우저가 있어 effect에서 그대로 반환하지 않는다
    if (atBottom.current) bottom.current?.scrollIntoView({ block: 'end' });
    else if (added > 0) setUnseen((n) => n + added);
  }, [count]);
  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (atBottom.current) setUnseen(0);
  };
  const jumpToLatest = () => {
    atBottom.current = true;
    setUnseen(0);
    bottom.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  };

  if (!v.agenda) {
    return (
      <div className="empty">
        <span className="typing" aria-label="불러오는 중"><i /><i /><i /></span>
        <p>{t('starting')}</p>
      </div>
    );
  }

  // 메인에게 맡긴 일은 회의와 다른 화면 (지시 → 결과 → 검토·다시 고쳐 → 보고)
  if (v.agenda.mode === 'task') return <TaskDetail id={id} view={v} isLive={isLive} status={status} onApprove={onApprove} />;

  const stop = () => {
    if (confirm(t('stop.confirm'))) void api.stopMeeting();
  };
  const usedPct = v.maxCalls ? Math.min(100, Math.round((v.calls / v.maxCalls) * 100)) : 0;
  const debaterNames = v.debaters.map((d) => d.name).join(' · ');
  // 긴 안건·이유·제약은 줄여 보여 대화가 화면을 차지하게 한다 (누르면 펼침)
  const long = v.agenda.topic.length > 90 || Boolean(v.agenda.why) || v.agenda.constraints.join('').length > 80;

  return (
    <div className="meeting-work">
      <header className="head meeting-head">
        <div className={`head-main${headFull ? ' expanded' : ''}`}>
          <h1 className={headFull ? undefined : 'clamp-2'} title={headFull ? undefined : v.agenda.topic}>
            {v.agenda.topic}
          </h1>
          <div className="meta">
            <span>
              {t('chair')} {v.chair?.name}
            </span>
            <span className="sep" />
            <span>
              {t('debaters')} {debaterNames}
            </span>
            {v.agenda.readableDir && (
              <>
                <span className="sep" />
                <span title={v.agenda.readableDir}>파일 읽기 {v.agenda.readableDir}</span>
              </>
            )}
            {v.agenda.browser && (
              <>
                <span className="sep" />
                <span>웹 브라우저 {v.agenda.browser === 'visible' ? '보이는 창' : '숨김'}</span>
              </>
            )}
          </div>
          {v.agenda.origin === 'autopilot' && (
            <div className="meta">
              <span className="tag outline">자율 모드</span>
              {v.agenda.why && (
                <span className={headFull ? undefined : 'clamp-1'} title={headFull ? undefined : v.agenda.why}>
                  고른 이유: {v.agenda.why}
                </span>
              )}
            </div>
          )}
          {v.agenda.constraints.length > 0 && (
            <div className="meta">
              <span className={headFull ? undefined : 'clamp-1'} title={headFull ? undefined : v.agenda.constraints.join('\n')}>
                {t('constraint')}: {v.agenda.constraints.join(' · ')}
              </span>
            </div>
          )}
          {long && (
            <button className="link-btn head-toggle" aria-expanded={headFull} onClick={() => setHeadFull((x) => !x)}>
              {headFull ? '접기' : '안건 전체 보기'}
            </button>
          )}
          <StageBar steps={stages(v)} />
        </div>
        <div className="head-side">
          {isLive ? (
            <div className="meeting-controls" role="group" aria-label="회의 전체 조작">
              <button className="btn sm" disabled={!can.addRound} onClick={() => void act({ type: 'add_round' })} title="한 라운드를 더 합니다. 의장이 합의라고 해도 이어 갑니다.">
                <Icon name="plus" sm />
                {t('round.add')}
              </button>
              <button className="btn sm" disabled={!can.conclude} onClick={() => void act({ type: 'conclude' })} title="이번 라운드까지 듣고 의장 판정으로 넘어갑니다.">
                <Icon name="flag" sm />
                {v.concludeRequested ? '결론 요청됨' : t('conclude.now')}
              </button>
              {v.paused ? (
                <button className="btn sm primary" disabled={!can.pause} onClick={() => void act({ type: 'resume' })}>
                  <Icon name="play" sm />
                  재개
                </button>
              ) : (
                <button className="btn sm" disabled={!can.pause} onClick={() => void act({ type: 'pause' })} title="새 발언을 멈춥니다. 이미 시작된 발언은 끝까지 받습니다. (Ctrl+Shift+P: 어느 화면에서나 멈춤·재개)">
                  <Icon name="pause" sm />
                  {t('pause')}
                </button>
              )}
              <button className="btn sm danger" onClick={stop}>
                <Icon name="stop" sm />
                {t('stop')}
              </button>
            </div>
          ) : (
            <StatusTag v={v} />
          )}
          <div className="budget">
            <span className={`budget-label${usedPct >= 85 ? ' warn' : ''}`}>
              {t('budget')}{' '}
              <b className="num">
                {t('calls')} {v.calls}
                {v.maxCalls ? ` / ${v.maxCalls}` : ''}
              </b>
            </span>
            <div className={`meter${usedPct >= 85 ? ' warn' : ''}`} aria-hidden="true">
              <i style={{ width: `${usedPct}%` }} />
            </div>
          </div>
        </div>
      </header>

      {/* 좁은 창에서는 대화와 상태판을 탭으로 바꿔 본다 (넓으면 숨김) */}
      <div className="split-tabs" role="tablist" aria-label="회의 보기">
        <button className="tab" role="tab" aria-selected={pane === 'convo'} onClick={() => setPane('convo')}>
          대화
        </button>
        <button className="tab" role="tab" aria-selected={pane === 'board'} onClick={() => setPane('board')}>
          {v.verdict ? t('verdict') : '상태판'}
          {v.phase === 'ended' && (status === 'pending' || status === 'held' || !status) && <span className="badge count">!</span>}
        </button>
      </div>
      <div className={`meeting-split${pane === 'board' ? ' show-board' : ''}`}>
        <div className="convo">
          <div className="msgs" aria-live="polite" onScroll={onScroll}>
            {isLive && v.paused && (
              <div className="pause-band" role="status">
                <Icon name="pause" sm />
                <span>일시정지됨 — 이미 시작된 발언은 마저 받고, 새 발언은 재개할 때까지 기다립니다.</span>
                <button className="btn sm primary" onClick={() => void act({ type: 'resume' })}>
                  <Icon name="play" sm />
                  재개
                </button>
              </div>
            )}
            {/* 대표 개입이 라운드 시작 전에 있었다면 1라운드 앞에 */}
            {!v.rounds.length && v.owner.map((m, i) => <OwnerMsg key={`o${i}`} v={v} m={m} />)}
            {v.rounds.map((r) => (
              <div key={r.round} style={{ display: 'contents' }}>
                <div className="round-divider">
                  <span>
                    {r.round}
                    {t('round.n')} · {r.round === 1 ? t('round.first') : t('round.rebuttal')} · {hhmm(r.startedAt)}
                  </span>
                </div>
                {roundItems(v, r.round).map((it) =>
                  it.kind === 'statement' ? (
                    <StatementMsg key={`${it.s.participantId}-${it.s.round}`} v={v} s={it.s} />
                  ) : it.kind === 'board' ? (
                    <BoardMsg key="board" v={v} round={r.round} />
                  ) : (
                    <OwnerMsg key={`o${it.i}`} v={v} m={it.m} />
                  ),
                )}
              </div>
            ))}
            {v.verdict && <VerdictMsg v={v} />}
            {isLive && <LiveIndicator v={v} />}
            {v.phase === 'failed' && <div className="banner danger">{t('failed.meeting')}: {v.error}</div>}
            {v.phase === 'aborted' && <div className="banner">{t('aborted.meeting')}</div>}
            {!isLive && (v.phase === 'failed' || v.phase === 'aborted' || status === 'broken') && (
              <div className="rerun-box">
                {status === 'broken' && <p>기록이 중간에 끊겼습니다. 회의 중에 앱이 갑자기 닫혔을 수 있습니다.</p>}
                <div className="inline">
                  <button
                    className="btn"
                    onClick={async () => {
                      setActionError('');
                      try {
                        onStarted((await api.rerunMeeting(id)).id);
                      } catch (e) {
                        setActionError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e));
                      }
                    }}
                  >
                    <Icon name="refresh" sm />
                    같은 안건으로 다시 열기
                  </button>
                  <span className="muted">
                    같은 직원·규칙으로 새 회의를 엽니다{v.owner.some((m) => m.kind === 'instruction') ? '. 이 회의 중에 보낸 지시도 제약으로 이어 붙입니다' : ''}.
                  </span>
                </div>
              </div>
            )}
            <div ref={bottom} />
          </div>
          {unseen > 0 && (
            <button className="btn sm jump-latest" onClick={jumpToLatest}>
              <Icon name="down" sm />
              새 발언 {unseen}개
            </button>
          )}
          {isLive ? (
            <OwnerComposer v={v} enabled={can.talk} error={actionError} onSend={act} />
          ) : (
            actionError && <div className="composer"><div className="banner danger">{actionError}</div></div>
          )}
        </div>
        <SidePanel v={v} status={status} onApprove={onApprove} />
      </div>
    </div>
  );
}

function StatusTag({ v }: { v: MeetingView }) {
  const t = useT();
  if (v.phase === 'ended')
    return (
      <span className="tag warn">
        <Icon name="clock" />
        {t('pending')}
      </span>
    );
  if (v.phase === 'failed') return <span className="tag danger">{t('failed.meeting')}</span>;
  if (v.phase === 'aborted') return <span className="tag">{t('aborted.meeting')}</span>;
  return <span className="tag">기록 끊김</span>;
}

function StageBar({ steps }: { steps: Step[] }) {
  const t = useT();
  const label = (s: Step) =>
    s.key === 'submit' ? t('stage.submit') : s.key === 'verdict' ? t('stage.verdict') : s.key === 'approve' ? t('stage.approve') : s.round! <= 3 ? t(`stage.r${s.round}`) : `${s.round}R`;
  return (
    <div className="stage" aria-label="진행 단계">
      {steps.map((s, i) => (
        <div key={`${s.key}-${s.round ?? ''}`} style={{ display: 'contents' }}>
          {i > 0 && <span className={`stage-line${s.state === 'done' || s.state === 'now' ? ' done' : ''}`} />}
          <span className={`stage-step ${s.state}`} aria-current={s.state === 'now' ? 'step' : undefined}>
            <span className="pip">{s.state === 'done' && <Icon name="check" />}</span>
            <span>{label(s)}</span>
          </span>
        </div>
      ))}
    </div>
  );
}

function Avatar({ v, id }: { v: MeetingView; id: string }) {
  const p = personById(v, id);
  const a = avatarOf(p?.kind ?? '', id === v.chair?.id);
  return <span className={`avatar ${a.cls}`}>{a.initials}</span>;
}

/** 요약: 입장 한 줄과 (바꿨다면) 바꾼 이유 */
function StatementSummary({ d }: { d: Statement }) {
  const t = useT();
  return (
    <>
      <p>
        <b>{d.position}</b>
      </p>
      {d.changed_because && (
        <p>
          <span className="tag ok">{t('changed')}</span> {d.changed_because}
        </p>
      )}
    </>
  );
}

/** 요약 밖에 더 볼 것: 근거·비판·동의·실패 조건·의장 질문에 대한 답 */
const hasDetail = (d: Statement) => Boolean(d.reasoning?.length || d.critiques?.length || d.agreements?.length || d.fails_when?.length || d.answer_to_chair);

function StatementBody({ d }: { d: Statement }) {
  const t = useT();
  return (
    <>
      <StatementSummary d={d} />
      {d.reasoning?.length ? (
        <ul>
          {d.reasoning.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ul>
      ) : null}
      {d.critiques?.map((c, i) => (
        <p key={`c${i}`}>
          <b>
            {c.target}안 {t('weakness')}:
          </b>{' '}
          {c.weakness}
          {c.evidence && <span className="muted"> (근거: {c.evidence})</span>}
        </p>
      ))}
      {d.agreements?.map((a, i) => (
        <p key={`a${i}`}>
          <b>
            {a.target}안 {t('agree')}:
          </b>{' '}
          {a.point}
          {a.but_fails_when && <span className="muted"> / {t('fails.when')}: {a.but_fails_when}</span>}
        </p>
      ))}
      {d.fails_when?.length ? (
        <p className="muted">
          {t('fails.when')}: {d.fails_when.join(' / ')}
        </p>
      ) : null}
      {d.answer_to_chair && (
        <p>
          <b>{t('answer.chair')}:</b> {d.answer_to_chair}
        </p>
      )}
    </>
  );
}

/** 형식 없이 쓴 글: 앞 몇 줄(또는 맨 앞 요약)만 먼저 */
function PlainFold({ text }: { text: string }) {
  const s = summarize(text);
  return <Fold more={s.more} summary={<p style={{ whiteSpace: 'pre-wrap' }}>{s.summary}</p>} full={<p style={{ whiteSpace: 'pre-wrap' }}>{text}</p>} />;
}

function StatementMsg({ v, s }: { v: MeetingView; s: StatementView }) {
  const t = useT();
  const p = personById(v, s.participantId);
  return (
    <div className="msg">
      <Avatar v={v} id={s.participantId} />
      <div>
        <div className="msg-head">
          <b>{p?.name ?? s.participantId}</b>
          <span className="tag outline">{s.label}안</span>
          <time>{hhmm(s.ts)}</time>
        </div>
        {s.failed ? (
          <div className="msg-body">
            <p className="c-danger">
              {t('failed.say')}: {s.failed}
            </p>
          </div>
        ) : (
          <div className="msg-body">{s.data ? <Fold more={hasDetail(s.data)} summary={<StatementSummary d={s.data} />} full={<StatementBody d={s.data} />} /> : <PlainFold text={s.raw ?? ''} />}</div>
        )}
      </div>
    </div>
  );
}

function ChairMsg({ v, at, children }: { v: MeetingView; at?: string; children: ReactNode }) {
  const t = useT();
  return (
    <div className="msg chair">
      <span className="avatar av-chair">의</span>
      <div>
        <div className="msg-head">
          <b>{t('chair')}</b>
          <span className="tag outline">{v.chair?.name}</span>
          <time>{hhmm(at)}</time>
        </div>
        <div className="msg-body">{children}</div>
      </div>
    </div>
  );
}

function BoardMsg({ v, round }: { v: MeetingView; round: number }) {
  const t = useT();
  const r = v.rounds.find((x) => x.round === round)!;
  const b = r.board!;
  return (
    <ChairMsg v={v} at={r.boardAt}>
      <p>
        {round}
        {t('round.n')} {t('board.done')} — {t('agreed')} {b.agreed?.length ?? 0} · {t('open')} {b.open_issues?.length ?? 0}
        {b.consensus ? ` · ${t('consensus')}` : ''}
      </p>
      {b.next_question && !b.consensus && (
        <p>
          <b>{t('next.question')}:</b> {b.next_question}
        </p>
      )}
    </ChairMsg>
  );
}

const STATUS_TERM: Partial<Record<MeetingSummary['status'], string>> = { pending: 'pending', held: 'hold', approved: 'approve', changes: 'revise', rejected: 'reject' };

function VerdictMsg({ v }: { v: MeetingView }) {
  const t = useT();
  const verdict = v.verdict!;
  return (
    <ChairMsg v={v} at={v.verdictAt}>
      <p>
        <b>
          {t('stage.verdict')} — {t('adopted')} {verdict.adopted}
        </b>
      </p>
      <Clamp text={verdict.conclusion ?? ''} lines={6} />
      {v.decisionFile && <p className="muted">{t('decision.file')}: {v.decisionFile}</p>}
    </ChairMsg>
  );
}

function LiveIndicator({ v }: { v: MeetingView }) {
  const t = useT();
  const a = activity(v);
  if (a.kind === 'done') return null;
  if (a.kind === 'debaters')
    return (
      <>
        {a.who.map((p) => (
          <div className="msg" key={p.id}>
            <Avatar v={v} id={p.id} />
            <div>
              <div className="msg-head">
                <b>{p.name}</b>
                <span className="tag outline">{v.labels[p.id]}안</span>
                <time>{t('writing')}</time>
              </div>
              <div className="msg-body">
                <span className="typing" aria-label={t('writing')}><i /><i /><i /></span>
              </div>
            </div>
          </div>
        ))}
      </>
    );
  // 일시정지 중에는 새 호출이 시작되지 않는다 (이미 쓰고 있던 발언만 위에서 계속 보인다)
  if (v.paused)
    return (
      <div className="round-divider live-note">
        <span>일시정지됨 — 재개하면 이어서 진행합니다</span>
      </div>
    );
  const text = { starting: t('starting'), board: t('chair.summarizing'), 'next-round': t('next.round'), verdict: t('chair.judging'), saving: t('saving') }[a.kind];
  return (
    <div className="round-divider live-note">
      <span>
        {text}
        <span className="typing" aria-hidden="true"><i /><i /><i /></span>
      </span>
    </div>
  );
}

function SidePanel({ v, status, onApprove }: { v: MeetingView; status?: MeetingSummary['status']; onApprove: () => void }) {
  const t = useT();
  if (v.verdict) return <VerdictPanel v={v} status={status} onApprove={onApprove} />;
  const b = [...v.rounds].reverse().find((r) => r.board)?.board;
  const r = currentRound(v);
  return (
    <aside className="board" aria-label={t('board')}>
      <div className="section-title">
        <span>{t('board')}</span>
        <span>{b ? `${b.round ?? r?.round}${t('round.n')} · 익명` : '1라운드가 끝나면 채워집니다'}</span>
      </div>
      {b && (
        <>
          <div className="board-block">
            <h2>
              {t('compare')} <span className="count">{b.options?.length ?? 0}</span>
            </h2>
            {b.options?.map((o) => {
              const rej = b.rejected?.find((x) => x.id === o.id);
              return (
                <div key={o.id} className={`option${rej ? ' rejected' : ''}`}>
                  <span className="option-id">{o.id}</span>
                  <div>
                    <Clamp text={o.summary ?? ''} lines={4} />
                    {rej && <small className="c-danger">{t('rejected')}: {rej.reason}</small>}
                  </div>
                </div>
              );
            })}
          </div>
          <Points title={t('agreed')} icon="check" cls="is-ok" items={b.agreed ?? []} />
          <div className="board-block">
            <h2>
              {t('open')} <span className="count">{b.open_issues?.length ?? 0}</span>
            </h2>
            <ul className="points">
              {b.open_issues?.map((i, n) => (
                <li key={n}>
                  <span className="is-open">
                    <Icon name="alert" sm />
                  </span>
                  <span>{i.issue}</span>
                  <small />
                  <span className="issue-sides">
                    {i.for && <span>찬: {i.for}</span>}
                    {i.against && <span>반: {i.against}</span>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
      {v.deniedReads.length > 0 && (
        <div className="banner">
          <Icon name="lock" sm /> {t('denied')}: {v.deniedReads.flatMap((d) => d.files).join(', ')}
        </div>
      )}
    </aside>
  );
}

function Points({ title, icon, cls, items }: { title: string; icon: string; cls: string; items: string[] }) {
  return (
    <div className="board-block">
      <h2>
        {title} <span className="count">{items.length}</span>
      </h2>
      <ul className="points">
        {items.map((x, i) => (
          <li key={i}>
            <span className={cls}>
              <Icon name={icon} sm />
            </span>
            <span>{x}</span>
            <small />
          </li>
        ))}
      </ul>
    </div>
  );
}

function VerdictPanel({ v, status, onApprove }: { v: MeetingView; status?: MeetingSummary['status']; onApprove: () => void }) {
  const t = useT();
  const verdict = v.verdict!;
  const total = (s?: Record<string, number>) => CRITERIA.reduce((n, c) => n + (s?.[c] ?? 0), 0);
  return (
    <aside className="board" aria-label={t('verdict')}>
      <div className="section-title">
        <span>{t('verdict')}</span>
        <span>{hhmm(v.verdictAt)} · 익명 채점</span>
      </div>
      {v.phase === 'ended' && (
        <div className="decision-call">
          <p>
            <b>
              {t('adopted')} {verdict.adopted} — {t(STATUS_TERM[status ?? 'pending'] ?? 'pending')}
            </b>
          </p>
          <div>
            <button className={`btn ${status === 'pending' || status === 'held' || !status ? 'primary' : ''}`} onClick={onApprove}>
              <Icon name="inbox" sm />
              {status === 'pending' || status === 'held' || !status ? t('go.approve') : '결재 보기'}
            </button>
          </div>
        </div>
      )}
      <div className="board-block">
        <h2>
          {t('compare')} <span className="count">{verdict.options?.length ?? 0}</span>
        </h2>
        {verdict.options?.map((o) => (
          <div key={o.id} className={`option${o.id === verdict.adopted ? ' win' : ''}`}>
            <span className="option-id">{o.id}</span>
            <div>
              <Clamp text={o.summary ?? ''} lines={4} />
              <div className="option-score">
                <b className="num">{total(o.scores)}</b>/ 50
              </div>
            </div>
          </div>
        ))}
      </div>
      <Points title={t('verified')} icon="check" cls="is-ok" items={verdict.verified ?? []} />
      <div className="board-block">
        <h2>
          {t('unverified')} <span className="count">{verdict.unverified?.length ?? 0}</span>
        </h2>
        <ul className="points">
          {verdict.unverified?.map((x, i) => (
            <li key={i}>
              <span className="is-open">
                <Icon name="alert" sm />
              </span>
              <span>{x}</span>
              <small />
            </li>
          ))}
        </ul>
      </div>
      {verdict.strongest_dissent && (
        <div className="board-block">
          <h2>{t('dissent')}</h2>
          <p style={{ fontSize: 13.5 }}>{verdict.strongest_dissent}</p>
        </div>
      )}
    </aside>
  );
}

type RoundItem = { kind: 'statement'; ts: string; s: StatementView } | { kind: 'board'; ts: string } | { kind: 'owner'; ts: string; m: OwnerMessage; i: number };

/** 한 라운드의 발언·상태판·대표 개입을 일어난 순서대로 */
function roundItems(v: MeetingView, round: number): RoundItem[] {
  const r = v.rounds.find((x) => x.round === round)!;
  const items: RoundItem[] = r.statements.map((s) => ({ kind: 'statement', ts: s.ts, s }));
  if (r.board) items.push({ kind: 'board', ts: r.boardAt ?? '' });
  v.owner.forEach((m, i) => {
    if (m.round === round) items.push({ kind: 'owner', ts: m.ts, m, i });
  });
  // 같은 시각이면 원래 순서를 지킨다 (sort는 안정 정렬)
  return items.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
}

const nameOf = (v: MeetingView, id?: string) => (id ? (personById(v, id)?.name ?? id) : '');

function OwnerMsg({ v, m }: { v: MeetingView; m: OwnerMessage }) {
  const t = useT();
  if (m.kind === 'instruction' || m.kind === 'question')
    return (
      <div className="msg owner-msg">
        <span className="avatar">나</span>
        <div>
          <div className="msg-head">
            <b>{t('owner')}</b>
            <span className="tag outline">{m.kind === 'instruction' ? '지시 · 모두에게' : `질문 → ${nameOf(v, m.to)}`}</span>
            <time>{hhmm(m.ts)}</time>
          </div>
          <div className="msg-body">
            <p style={{ whiteSpace: 'pre-wrap' }}>{m.text}</p>
          </div>
        </div>
      </div>
    );
  if (m.kind === 'answer' || m.kind === 'answer_failed')
    return (
      <div className="msg">
        <Avatar v={v} id={m.from!} />
        <div>
          <div className="msg-head">
            <b>{nameOf(v, m.from)}</b>
            <span className="tag outline">{t('owner')} 질문에 답</span>
            <time>{hhmm(m.ts)}</time>
          </div>
          <div className="msg-body">
            {m.kind === 'answer' ? <PlainFold text={m.text ?? ''} /> : <p className="c-danger">답하지 못했습니다: {m.text}</p>}
          </div>
        </div>
      </div>
    );
  const text =
    m.kind === 'round_added'
      ? `${t('owner')}가 라운드를 추가했습니다 (최대 ${m.maxRounds}라운드)`
      : m.kind === 'conclude'
        ? `${t('owner')}가 이번 라운드 뒤 결론을 요청했습니다`
        : m.kind === 'paused'
          ? `${t('owner')}가 회의를 일시정지했습니다`
          : `${t('owner')}가 회의를 재개했습니다`;
  return (
    <div className="sys-line" role="note">
      <span>
        {text} · {hhmm(m.ts)}
      </span>
    </div>
  );
}

function OwnerComposer({ v, enabled, error, onSend }: { v: MeetingView; enabled: boolean; error: string; onSend: (a: OwnerAction) => Promise<boolean> }) {
  const t = useT();
  const [text, setText] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const mention = parseMention(text, v.debaters);
  const target = mention.to ?? to;
  const waiting = waitingAnswers(v);
  const send = async () => {
    const body = (mention.to ? mention.body : text).trim();
    if (!body || busy || !enabled) return;
    setBusy(true);
    const ok = await onSend(target ? { type: 'ask', to: target, text: body } : { type: 'instruct', text: body });
    setBusy(false);
    if (ok) setText('');
  };
  return (
    <div className="composer">
      {error && <div className="banner danger">{error}</div>}
      {waiting.length > 0 && (
        <p className="composer-note">
          <span className="typing" aria-hidden="true"><i /><i /><i /></span> {waiting.map((w) => nameOf(v, w)).join(', ')} 답하는 중
        </p>
      )}
      <div className="composer-box">
        <textarea
          rows={2}
          value={text}
          disabled={!enabled}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // 한글 입력 중(조합 중)에는 Enter로 보내지 않는다
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
          placeholder={
            !enabled
              ? '의장이 판정 중이라 지금은 보낼 수 없습니다'
              : target
                ? `${nameOf(v, target)}에게 질문 — 바로 답합니다`
                : '모두에게 지시 — 다음 발언부터 반영됩니다 (@이름 으로 한 명에게 질문)'
          }
          aria-label={target ? '직원에게 질문' : '대표 지시'}
        />
        <div className="composer-actions">
          <label className="to-select">
            <Icon name="at" sm />
            <select value={to} onChange={(e) => setTo(e.target.value)} disabled={!enabled || Boolean(mention.to)} aria-label="받는 사람">
              <option value="">모두에게 지시</option>
              {v.debaters.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}에게 질문
                </option>
              ))}
            </select>
          </label>
          {mention.unknown && <span className="muted composer-hint">@{mention.unknown}: 직원을 찾지 못했습니다</span>}
          <span className="spacer" />
          <span className="muted composer-hint keys">Enter 보내기 · Shift+Enter 줄바꿈</span>
          <button className="btn primary sm" disabled={!enabled || busy || !(mention.to ? mention.body : text).trim()} onClick={() => void send()}>
            <Icon name="send" sm />
            {target ? '질문하기' : t('send')}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 긴 글은 n줄까지만 보이고 "전체 보기"로 펼친다. 실제로 넘칠 때만 버튼이 나온다. */
function Clamp({ text, lines }: { text: string; lines: number }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && !open) setOverflows(el.scrollHeight > el.clientHeight + 1);
  }, [text, open]);
  return (
    <>
      <p ref={ref} className={open ? 'clamp-text' : 'clamp-text clamped'} style={open ? undefined : { WebkitLineClamp: lines }}>
        {text}
      </p>
      {(overflows || open) && (
        <button className="link-btn clamp-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? '접기' : '전체 보기'}
        </button>
      )}
    </>
  );
}
