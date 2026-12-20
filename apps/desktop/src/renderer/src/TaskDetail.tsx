// 메인에게 맡긴 일 화면: 대표 지시 → 메인의 나눠 지시 → 직원 결과 → 메인 검토(통과·다시 고쳐) 반복 → 최종 보고
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { personById, taskActivity, type MeetingView, type TaskCode } from '../../shared/meetingState.ts';
import type { MeetingSummary, OwnerAction } from '../../shared/types.ts';
import { api } from './api.ts';
import { Markdown } from './Markdown.tsx';
import { avatarOf, Fold, hhmm, Icon, useT } from './ui.tsx';
import { summarize } from '../../shared/summary.ts';

const ROLE: Record<string, string> = { developer: '개발', reviewer: '리뷰/QA', pm: 'PM' };

export function TaskDetail({ id, view: v, isLive, status, onApprove }: { id: string; view: MeetingView; isLive: boolean; status?: MeetingSummary['status']; onApprove: () => void }) {
  const t = useT();
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const bottom = useRef<HTMLDivElement>(null);
  const task = v.task;
  const steps = (task?.rounds.length ?? 0) + (task?.plan ? 1 : 0) + (task?.report ? 1 : 0) + v.owner.length;
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [steps]);

  const act = async (a: OwnerAction): Promise<boolean> => {
    setError('');
    try {
      await api.controlMeeting(id, a);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e));
      return false;
    }
  };
  const send = async () => {
    if (text.trim() && (await act({ type: 'instruct', text: text.trim() }))) setText('');
  };
  const name = (pid: string) => personById(v, pid)?.name ?? pid;
  const now = taskActivity(v);
  const usedPct = v.maxCalls ? Math.min(100, Math.round((v.calls / v.maxCalls) * 100)) : 0;
  const pending = v.phase === 'ended' && (status === 'pending' || status === 'held' || !status);

  // 시간 순서로 한 줄에: 계획 · 라운드별 결과와 검토 · 대표 지시 · 보고
  const items: { ts: string; node: ReactNode }[] = [];
  if (task?.plan)
    items.push({
      ts: task.planAt ?? '',
      node: (
        <MainMsg key="plan" v={v} at={task.planAt} label="나눠 지시">
          {task.plan.goal && <p><b>목표:</b> {task.plan.goal}</p>}
          <Fold
            more={task.plan.acceptance.length > 0 || task.plan.assignments.some((a) => a.deliverable || a.instruction.length > 50)}
            summary={
              <ul className="task-assign">
                {task.plan.assignments.map((a) => (
                  <li key={a.to}>
                    <span className="clamp-1">
                      <b>{name(a.to)}</b>에게 — {a.instruction}
                    </span>
                  </li>
                ))}
              </ul>
            }
            full={
              <>
                <ul className="task-assign">
                  {task.plan.assignments.map((a) => (
                    <li key={a.to}>
                      <b>{name(a.to)}</b>에게 — {a.instruction}
                      {a.deliverable && <span className="muted"> (낼 것: {a.deliverable})</span>}
                    </li>
                  ))}
                </ul>
                {task.plan.acceptance.length > 0 && <p className="muted">통과 기준: {task.plan.acceptance.join(' · ')}</p>}
              </>
            }
          />
        </MainMsg>
      ),
    });
  for (const r of task?.rounds ?? []) {
    for (const res of r.results)
      items.push({
        ts: res.ts,
        node: (
          <div key={`res-${r.round}-${res.participantId}`} className="msg">
            <WorkerAvatar v={v} id={res.participantId} />
            <div>
              <div className="msg-head">
                <b>{name(res.participantId)}</b>
                <span className="tag outline">{r.round === 1 ? '결과' : `다시 낸 결과 · ${r.round - 1}번째 수정`}</span>
                <time>{hhmm(res.ts)}</time>
              </div>
              <div className="msg-body">
                {res.code && <CodeChange code={res.code} />}
                {res.failed ? (
                  <p className="c-danger">일하지 못했습니다: {res.failed}</p>
                ) : (
                  <ResultFold text={res.text} />
                )}
              </div>
            </div>
          </div>
        ),
      });
    if (r.reviews)
      items.push({
        ts: r.reviewAt ?? '',
        node: (
          <MainMsg key={`rev-${r.round}`} v={v} at={r.reviewAt} label={`${r.round}번째 검토`}>
            <Fold
              more={r.reviews.some((x) => x.feedback.length > 100 || Boolean(x.checks?.length))}
              summary={
                <ul className="task-reviews">
                  {r.reviews.map((x) => (
                    <li key={x.to} className="clamp-2">
                      <span className={`tag ${x.verdict === 'accept' ? 'ok' : 'warn'}`}>{x.verdict === 'accept' ? '통과' : '다시 고쳐'}</span> <b>{name(x.to)}</b> — {x.feedback}
                    </li>
                  ))}
                </ul>
              }
              full={
                <ul className="task-reviews">
                  {r.reviews.map((x) => (
                    <li key={x.to}>
                      <span className={`tag ${x.verdict === 'accept' ? 'ok' : 'warn'}`}>{x.verdict === 'accept' ? '통과' : '다시 고쳐'}</span> <b>{name(x.to)}</b> — {x.feedback}
                      {x.checks && x.checks.length > 0 && (
                        <ul className="task-checks" aria-label="메인이 돌려 본 명령">
                          {x.checks.map((c, i) => (
                            <li key={i}>
                              <Icon name="terminal" sm />
                              <code>{c}</code>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  ))}
                </ul>
              }
            />
          </MainMsg>
        ),
      });
  }
  for (const m of v.owner)
    if (m.kind === 'instruction')
      items.push({
        ts: m.ts,
        node: (
          <div key={`own-${m.ts}`} className="msg owner-msg">
            <span className="avatar">나</span>
            <div>
              <div className="msg-head">
                <b>{t('owner')}</b>
                <span className="tag outline">지시 · 메인에게</span>
                <time>{hhmm(m.ts)}</time>
              </div>
              <div className="msg-body">
                <p style={{ whiteSpace: 'pre-wrap' }}>{m.text}</p>
              </div>
            </div>
          </div>
        ),
      });
    else if (m.kind === 'paused' || m.kind === 'resumed')
      items.push({ ts: m.ts, node: <div key={`sys-${m.ts}`} className="sys-line" role="note"><span>{t('owner')}가 {m.kind === 'paused' ? '일시정지했습니다' : '재개했습니다'} · {hhmm(m.ts)}</span></div> });
  if (task?.report)
    items.push({
      ts: v.verdictAt ?? '',
      node: (
        <MainMsg key="report" v={v} at={v.verdictAt} label="대표님께 보고">
          <p><b>{task.report.summary}</b></p>
          <Fold
            more={Boolean(task.report.result)}
            summary={null}
            full={
              <div className="ap-doc">
                <Markdown text={task.report.result} />
              </div>
            }
          />
          {task.report.open_issues.length > 0 && (
            <>
              <p className="section-title">남은 문제</p>
              <ul>{task.report.open_issues.map((x, i) => <li key={i}>{x}</li>)}</ul>
            </>
          )}
          {task.report.owner_actions.length > 0 && (
            <>
              <p className="section-title">대표님이 할 일 (승인하면 업무 보드로)</p>
              <ul>{task.report.owner_actions.map((x, i) => <li key={i}>{x}</li>)}</ul>
            </>
          )}
          {task.code?.files && task.code.files.length > 0 && (
            <p className="muted">바뀐 코드 {task.code.files.length}개 파일 · 승인하면 작업 브랜치 <code>{task.code.branch}</code>를 지금 브랜치에 병합합니다 (push 안 함)</p>
          )}
          {pending && (
            <button className="btn primary sm" onClick={onApprove}>
              <Icon name="inbox" sm />
              결재하기
            </button>
          )}
        </MainMsg>
      ),
    });
  items.sort((a, b) => a.ts.localeCompare(b.ts));

  const doing =
    now.kind === 'planning'
      ? '메인이 일을 나눠 지시하는 중'
      : now.kind === 'working'
        ? `${now.waiting.map(name).join(', ')}이(가) 일하는 중`
        : now.kind === 'reviewing'
          ? '메인이 결과를 검토하는 중'
          : now.kind === 'reporting'
            ? '메인이 대표님께 보고를 쓰는 중'
            : '';

  return (
    <div className="meeting-work task-work">
      <header className="head meeting-head">
        <div className="head-main">
          <div className="inline">
            <span className="tag outline">맡긴 일</span>
          </div>
          <h1 className="clamp-2" title={v.agenda!.topic}>
            {v.agenda!.topic}
          </h1>
          <div className="meta">
            <span>메인 {v.chair?.name}</span>
            <span className="sep" />
            <span>직원 {v.debaters.map((d) => `${d.name}${d.role ? `(${ROLE[d.role] ?? d.role})` : ''}`).join(' · ')}</span>
            {v.agenda!.readableDir && (
              <>
                <span className="sep" />
                <span title={v.agenda!.readableDir}>파일 읽기 {v.agenda!.readableDir}</span>
              </>
            )}
            {v.agenda!.browser && (
              <>
                <span className="sep" />
                <span>웹 브라우저 {v.agenda!.browser === 'visible' ? '보이는 창' : '숨김'}</span>
              </>
            )}
            {task?.code && (
              <>
                <span className="sep" />
                <span title={task.code.dir}>작업 브랜치 {task.code.branch}</span>
              </>
            )}
          </div>
          {v.agenda!.constraints.length > 0 && (
            <div className="meta">
              <span className="clamp-1" title={v.agenda!.constraints.join('\n')}>
                {t('constraint')}: {v.agenda!.constraints.join(' · ')}
              </span>
            </div>
          )}
        </div>
        <div className="head-side">
          {isLive ? (
            <div className="meeting-controls" role="group" aria-label="맡긴 일 조작">
              {v.paused ? (
                <button className="btn sm primary" onClick={() => void act({ type: 'resume' })}>
                  <Icon name="play" sm />
                  재개
                </button>
              ) : (
                <button className="btn sm" onClick={() => void act({ type: 'pause' })} title="새 AI 호출을 멈춥니다. 이미 시작된 일은 끝까지 받습니다. (Ctrl+Shift+P)">
                  <Icon name="pause" sm />
                  {t('pause')}
                </button>
              )}
              <button className="btn sm danger" onClick={() => confirm('맡긴 일을 중단할까요? 실행 중인 AI를 끕니다.') && void api.stopMeeting()}>
                <Icon name="stop" sm />
                {t('stop')}
              </button>
            </div>
          ) : (
            <span className={`tag ${v.phase === 'ended' ? 'warn' : v.phase === 'failed' ? 'danger' : ''}`}>
              {v.phase === 'ended' ? t('pending') : v.phase === 'failed' ? '실패' : v.phase === 'aborted' ? '중단됨' : '기록 끊김'}
            </span>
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

      <div className="convo task-convo">
        <div className="msgs" aria-live="polite">
          <div className="msg owner-msg">
            <span className="avatar">나</span>
            <div>
              <div className="msg-head">
                <b>{t('owner')}</b>
                <span className="tag outline">메인에게 맡김</span>
                <time>{hhmm(v.startedAt)}</time>
              </div>
              <div className="msg-body">
                <p style={{ whiteSpace: 'pre-wrap' }}>{v.agenda!.topic}</p>
              </div>
            </div>
          </div>
          {items.map((x) => x.node)}
          {isLive && v.paused && <div className="pause-band" role="status"><Icon name="pause" sm /> 일시정지됨 — 재개하면 이어서 진행합니다</div>}
          {isLive && !v.paused && doing && (
            <div className="sys-line live-line" role="status">
              <span className="typing" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span>{doing}</span>
            </div>
          )}
          {v.phase === 'failed' && <div className="banner danger">맡긴 일이 실패했습니다: {v.error}</div>}
          <div ref={bottom} />
        </div>
        {isLive && (
          <div className="composer">
            {error && <div className="banner danger">{error}</div>}
            <div className="composer-box">
              <textarea
                rows={2}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void send();
                  }
                }}
                placeholder="메인에게 지시 — 다음 검토와 보고부터 반영합니다"
                aria-label="메인에게 지시"
              />
              <button className="btn sm primary" disabled={!text.trim()} onClick={() => void send()}>
                <Icon name="send" sm />
                메인에게 지시
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function MainMsg({ v, at, label, children }: { v: MeetingView; at?: string; label: string; children: ReactNode }) {
  return (
    <div className="msg chair">
      <span className="avatar av-chair">메</span>
      <div>
        <div className="msg-head">
          <b>메인</b>
          <span className="tag outline">{label}</span>
          <span className="muted">{v.chair?.name}</span>
          <time>{hhmm(at)}</time>
        </div>
        <div className="msg-body">{children}</div>
      </div>
    </div>
  );
}

/** 직원 결과: 맨 앞 "## 요약"(없으면 앞 3줄)만 먼저, 전문은 펼쳐서 */
function ResultFold({ text }: { text: string }) {
  const s = summarize(text);
  return (
    <Fold
      more={s.more}
      summary={<div className="ap-doc"><Markdown text={s.summary} /></div>}
      full={<div className="ap-doc"><Markdown text={text} /></div>}
    />
  );
}

function WorkerAvatar({ v, id }: { v: MeetingView; id: string }) {
  const p = personById(v, id);
  const a = avatarOf(p?.kind ?? '', false);
  return <span className={`avatar ${a.cls}`}>{a.initials}</span>;
}

/** 코드 담당의 결과: 바뀐 파일과 (펼치면) 바뀐 내용 */
export function CodeChange({ code }: { code: Pick<TaskCode, 'files' | 'diff'> }) {
  return (
    <div className="work-files">
      <span className="field-label">바뀐 파일 {code.files.length}개 (작업 시작부터 누적)</span>
      {code.files.length === 0 ? (
        <p className="muted">바뀐 파일이 없습니다.</p>
      ) : (
        <ul>
          {code.files.map((f) => (
            <li key={f.path}>
              <code>{f.path}</code> <span className="c-ok">+{f.added}</span> <span className="c-danger">−{f.removed}</span>
            </li>
          ))}
        </ul>
      )}
      {code.diff && (
        <details className="task-result">
          <summary>바뀐 내용 (diff) 펼치기</summary>
          <pre className="work-diff">{code.diff}</pre>
        </details>
      )}
    </div>
  );
}
