import { useEffect, useState } from 'react';
import { autopilotProgress, currentRun, limitChanges, limitsToSettings, remaining } from '../../shared/autopilotState.ts';
import type { AutopilotCommand, AutopilotEvent, AutopilotSettings, AutopilotStatus, BrowserMode, Company } from '../../shared/types.ts';
import { api } from './api.ts';
import { hhmm, Icon, useT } from './ui.tsx';

const DEFAULTS: AutopilotSettings = { goal: 'improve', brief: '', hours: 8, maxCycles: 6, maxCalls: 150, perMeetingCalls: 16, maxRounds: 2, minRounds: 1 };

type NumKey = Exclude<keyof AutopilotSettings, 'goal' | 'brief' | 'browser'>;

const BROWSER: { value: 'off' | BrowserMode; label: string }[] = [
  { value: 'off', label: '끔' },
  { value: 'visible', label: '보이는 창' },
  { value: 'headless', label: '숨김' },
];

const GOALS: { value: AutopilotSettings['goal']; label: string; help: string }[] = [
  { value: 'improve', label: '프로젝트 개선', help: '프로젝트 폴더를 살펴 기능·코드 품질·테스트·디자인 개선 안건을 찾습니다.' },
  { value: 'revenue', label: '수익 찾기', help: '돈 버는 아이디어를 찾고, 검증 → 실행 계획 → 첫 결과물 순서로 파고듭니다. 결제·계정·외부 게시처럼 돈이나 바깥과 엮이는 일은 결재 대기로만 올립니다.' },
];

const STOP_REASON: Record<string, string> = {
  aborted: '대표가 멈췄습니다',
  deadline: '정한 시간이 끝났습니다',
  budget: '호출 예산을 다 썼습니다',
  cycles: '정한 회의 수를 마쳤습니다',
  failures: '연속으로 실패해 멈췄습니다',
  'nothing-to-do': '메인 AI가 지금 할 가치가 있는 일이 없다고 판단했습니다',
  finished: '대표 요청대로 회의를 마치고 멈췄습니다',
  error: '오류로 멈췄습니다',
};

/** 진행 중에 바꿀 수 있는 한도 */
const LIVE_KEYS = ['hours', 'maxCycles', 'maxCalls', 'perMeetingCalls'] as const;

export function AutopilotPanel({ status, company, liveId, onOpenMeeting }: { status: AutopilotStatus; company: Company; liveId?: string; onOpenMeeting: (id: string) => void }) {
  const t = useT();
  const [s, setS] = useState<AutopilotSettings>(DEFAULTS);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const run = currentRun(status.events);
  const p = autopilotProgress(status.events);
  const runGoal = GOALS.find((g) => g.value === p.goal);
  // 켜져 있으면 설정 칸을 지금 쓰는 한도로 맞춘다 (시작·조정 때마다)
  const live = limitsToSettings(p);
  const liveKey = JSON.stringify(live);
  useEffect(() => {
    if (status.running) setS((prev) => ({ ...prev, ...live, ...(p.goal === 'revenue' || p.goal === 'improve' ? { goal: p.goal } : {}) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveKey, status.running]);
  const changed = status.running && LIVE_KEYS.some((k) => live[k] !== undefined && live[k] !== s[k]);
  const field = (key: NumKey, label: string, min: number, max: number, step = 1) => (
    <label className="field">
      <span className="field-label">{label}</span>
      <input
        className="text num"
        type="number"
        min={min}
        max={max}
        step={step}
        value={s[key]}
        // 켜져 있는 동안에도 시간·회의 수·예산은 바꿀 수 있다 (라운드는 회의마다 정해져 있어 잠금)
        disabled={status.running && !(LIVE_KEYS as readonly string[]).includes(key)}
        onChange={(e) => setS({ ...s, [key]: Number(e.target.value) })}
      />
    </label>
  );
  const command = (c: AutopilotCommand) => act(() => api.controlAutopilot(c));

  const act = async (fn: () => Promise<void>) => {
    setError('');
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="autopilot">
      <header className="head">
        <div>
          <h1>자율 모드</h1>
          <div className="meta">
            <span>
              {t('ap.autopilot.intro')}
            </span>
          </div>
        </div>
        <div className="head-side">
          {status.running ? (
            <span className={`tag ${p.paused ? 'warn' : 'ok'}`}>
              <span className="dot" />
              {p.paused ? '일시정지' : p.finishing ? '이번 회의 뒤 멈춤' : '켜짐'}
              {runGoal ? ` · ${runGoal.label}` : ''}
            </span>
          ) : (
            <span className="tag">꺼짐</span>
          )}
        </div>
      </header>

      <div className="autopilot-body">
        <section className="autopilot-settings panel">
          {status.running && p.limits && (
            <div className="ap-progress" aria-label="진행 상황">
              <Meter label="회의" value={p.cycles} max={p.limits.maxCycles} />
              <Meter label="호출" value={p.calls} max={p.limits.maxCalls} />
              <p className="help">{remaining(p.limits.until)}</p>
              <div className="inline ap-controls">
                {p.paused ? (
                  <button className="btn primary sm" disabled={busy} onClick={() => void command({ type: 'resume' })}>
                    <Icon name="play" sm />
                    재개
                  </button>
                ) : (
                  <button className="btn sm" disabled={busy} onClick={() => void command({ type: 'pause' })} title="새 안건·새 발언을 멈춥니다. 진행 중인 회의도 함께 멈춥니다. (Ctrl+Shift+P: 어느 화면에서나 멈춤·재개)">
                    <Icon name="pause" sm />
                    일시정지
                  </button>
                )}
                <button className="btn sm" disabled={busy || p.finishing} onClick={() => void command({ type: 'finish' })} title="진행 중인 회의는 끝내고, 다음 안건은 찾지 않습니다.">
                  <Icon name="flag" sm />
                  {p.finishing ? '회의 뒤 멈춤 예정' : '이번 회의 뒤 멈추기'}
                </button>
                <button className="btn sm danger" disabled={busy} onClick={() => void act(api.stopAutopilot)} title="진행 중인 회의까지 지금 멈춥니다.">
                  <Icon name="stop" sm />
                  지금 멈추기
                </button>
              </div>
            </div>
          )}
          <h2>목표</h2>
          <div className="seg" role="group" aria-label="목표">
            {GOALS.map((g) => (
              <button key={g.value} type="button" aria-pressed={s.goal === g.value} disabled={status.running} onClick={() => setS({ ...s, goal: g.value })}>
                {g.label}
              </button>
            ))}
          </div>
          <p className="help">{GOALS.find((g) => g.value === s.goal)!.help}</p>
          <label className="field">
            <span className="field-label">{t('owner')} 메모 (선택)</span>
            <textarea
              className="text"
              rows={3}
              maxLength={1000}
              value={s.brief}
              disabled={status.running}
              onChange={(e) => setS({ ...s, brief: e.target.value })}
              placeholder={s.goal === 'revenue' ? '예: 초기 비용 10만원 이하, 하루 1시간만 쓸 수 있음, 개발·디자인 쪽이면 좋겠음' : '예: 이번 주는 회의실 화면 완성도에 집중'}
            />
          </label>
          <h2>웹 브라우저</h2>
          <div className="seg" role="group" aria-label="웹 브라우저">
            {BROWSER.map((b) => (
              <button
                key={b.value}
                type="button"
                aria-pressed={(s.browser ?? 'off') === b.value}
                disabled={status.running}
                onClick={() => setS(({ browser: _old, ...rest }) => (b.value === 'off' ? rest : { ...rest, browser: b.value as BrowserMode }))}
              >
                {b.label}
              </button>
            ))}
          </div>
          <p className="help">
            {s.browser
              ? `안건을 고르는 메인과 회의 토론자가 이 PC의 Chrome으로 웹 페이지를 보고 근거를 찾습니다(의장의 판정은 쓰지 않음). 저장된 AI 브라우저 로그인이 있으면 그 계정으로 읽기만 합니다. 결제·글쓰기·다운로드는 하지 않고, 사이클마다 시간이 조금 더 걸립니다.${s.browser === 'visible' ? ' 창을 닫으면 그 AI의 브라우저가 멈춥니다.' : ''}`
              : '끄면 메인은 알고 있는 것과 프로젝트 폴더만 보고 안건을 고르고, 회의에서도 웹을 보지 않습니다.'}
          </p>
          <h2>한도</h2>
          <p className="help">
            하나라도 닿으면 새 회의를 열지 않고 멈춥니다. 구독 사용량을 계속 씁니다.
            {status.running ? ' 켜져 있는 동안 바꾼 한도는 다음 안건부터 적용됩니다 (시간은 켠 때부터 셈).' : ''}
          </p>
          <div className="grid-3">
            {field('hours', '시간', 0.5, 24, 0.5)}
            {field('maxCycles', '최대 회의 수', 1, 100)}
            {field('maxCalls', '전체 호출 예산', 10, 2000)}
            {field('perMeetingCalls', '회의당 호출', 4, 60)}
            {field('maxRounds', '회의 최대 라운드', 1, 6)}
            {field('minRounds', '회의 최소 라운드', 1, 6)}
          </div>
          <p className="help">
            맡은 일: {company.work}
            <br />
            참석: {company.staff.filter((x) => x.role !== 'chair' && x.inMeetings).map((x) => x.name).join(', ')}
          </p>
          {changed && (
            <ul className="limit-preview" aria-label="바꾸면 이렇게 됩니다">
              {limitChanges(p, s).map((c) => (
                <li key={c.text} className={c.warn ? 'warn' : undefined}>
                  {c.warn && <Icon name="alert" sm />}
                  {c.text}
                </li>
              ))}
            </ul>
          )}
          {error && <div className="banner danger">{error}</div>}
          <div className="inline">
            {status.running ? (
              <button
                className="btn primary"
                disabled={busy || !changed}
                onClick={() => void command({ type: 'adjust', limits: Object.fromEntries(LIVE_KEYS.map((k) => [k, s[k]])) })}
              >
                <Icon name="sliders" sm />
                한도 바꾸기
              </button>
            ) : (
              <button className="btn primary" disabled={busy} onClick={() => void act(() => api.startAutopilot(s))}>
                <Icon name="refresh" sm />
                자율 모드 시작
              </button>
            )}
          </div>
        </section>

        <section className="autopilot-log" aria-live="polite">
          <div className="section-title">
            <span>진행 기록</span>
            <span>{run[0] ? `${hhmm(run[0].ts)} 시작` : '아직 없음'}</span>
          </div>
          {!run.length && <p className="muted">시작하면 메인 AI가 찾은 안건과 회의 결과가 여기에 쌓입니다.</p>}
          <ol className="ap-timeline">
            {run.map((e, i) => (
              <Entry key={i} e={e} run={run} last={i === run.length - 1 && status.running} liveId={liveId} onOpen={onOpenMeeting} />
            ))}
          </ol>
        </section>
      </div>
    </div>
  );
}

function Entry({ e, run, last, liveId, onOpen }: { e: AutopilotEvent; run: AutopilotEvent[]; last: boolean; liveId?: string; onOpen: (id: string) => void }) {
  const t = useT();
  const time = <time>{hhmm(e.ts)}</time>;
  switch (e.type) {
    case 'autopilot.started':
      return (
        <li className="ap-item">
          {time}
          <span>
            자율 모드 시작{GOALS.find((g) => g.value === e.goal) ? ` — ${GOALS.find((g) => g.value === e.goal)!.label}` : ''}
            {e.browser === 'visible' || e.browser === 'headless' ? ` · 웹 브라우저 ${e.browser === 'visible' ? '보이는 창' : '숨김'}` : ''}
          </span>
        </li>
      );
    case 'autopilot.planning':
      return (
        <li className="ap-item muted">
          {time}
          <span>
            {String(e.cycle)}번째: 메인 AI가 다음 안건을 찾는 중{last && <span className="typing" aria-hidden="true"><i /><i /><i /></span>}
          </span>
        </li>
      );
    case 'autopilot.plan': {
      const done = run.find((x) => x.type === 'autopilot.meeting' && x.cycle === e.cycle);
      const meetingId = (done?.meetingId as string | undefined) ?? (run.at(-1) === e || !done ? liveId : undefined);
      return (
        <li className="ap-item ap-plan">
          {time}
          <div>
            <div className="inline">
              <span className="tag outline">{String(e.category || '안건')}</span>
              <b>{String(e.topic)}</b>
            </div>
            {e.why ? <p className="muted">이유: {String(e.why)}</p> : null}
            {meetingId && (
              <button className="btn sm ghost" onClick={() => onOpen(meetingId)}>
                <Icon name="chat" sm />
                회의 보기
              </button>
            )}
          </div>
        </li>
      );
    }
    case 'autopilot.paused':
      return <li className="ap-item">{time}<span>대표가 자율 모드를 일시정지했습니다</span></li>;
    case 'autopilot.resumed':
      return <li className="ap-item">{time}<span>대표가 자율 모드를 재개했습니다</span></li>;
    case 'autopilot.finish_requested':
      return <li className="ap-item">{time}<span>대표 요청: 지금 회의까지만 하고 멈춥니다</span></li>;
    case 'autopilot.adjusted': {
      const l = e.limits as { maxCycles: number; maxCalls: number; perMeetingCalls: number; until: string };
      return (
        <li className="ap-item">
          {time}
          <span>
            한도 변경 — 회의 {l.maxCycles}건 · 호출 {l.maxCalls}회 · 회의당 {l.perMeetingCalls}회 · {hhmm(l.until)}까지
          </span>
        </li>
      );
    }
    case 'autopilot.duplicate':
      return <li className="ap-item muted">{time}<span>최근 회의와 겹쳐 다시 고름: {String(e.topic)}</span></li>;
    case 'autopilot.meeting':
      return (
        <li className="ap-item">
          {time}
          <span>
            {e.failed ? '회의가 끝나지 못함' : `회의 끝 — 채택 ${String(e.adopted ?? '-')}`} · 호출 {String(e.calls)} (누적 {String(e.totalCalls)}) · <span className="tag warn">{t('pending')}</span>
          </span>
        </li>
      );
    case 'autopilot.error':
      return <li className="ap-item c-danger">{time}<span>{String(e.step) === 'plan' ? '안건 찾기' : '회의'} 실패: {String(e.error)}</span></li>;
    case 'autopilot.nothing':
      return <li className="ap-item">{time}<span>메인 AI: {String(e.reason)}</span></li>;
    case 'autopilot.stopped':
      return (
        <li className="ap-item ap-stop">
          {time}
          <b>
            멈춤 — {STOP_REASON[String(e.reason)] ?? String(e.reason)}
            {e.error ? `: ${String(e.error)}` : ''}
          </b>
        </li>
      );
    default:
      return null;
  }
}

function Meter({ label, value, max }: { label: string; value: number; max: number }) {
  const pct = max ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className="ap-meter">
      <span className="budget-label">
        {label}{' '}
        <b className="num">
          {value} / {max}
        </b>
      </span>
      <div className={`meter${pct >= 85 ? ' warn' : ''}`} aria-hidden="true">
        <i style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
