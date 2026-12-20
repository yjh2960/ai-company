import { useCallback, useEffect, useRef, useState } from 'react';
import type { AutopilotStatus, Company, MeetingEvent, MeetingSummary } from '../../shared/types.ts';
import { api, isPreview } from './api.ts';
import { Approvals } from './Approvals.tsx';
import { Board } from './Board.tsx';
import { MeetingRoom } from './MeetingRoom.tsx';
import { PeopleSettings } from './PeopleSettings.tsx';
import { Reports } from './Reports.tsx';
import { Onboarding } from './Onboarding.tsx';
import { Icon, ToneProvider, useT, type Tone } from './ui.tsx';
import { liveMeetingId, pauseToggle, runningNow, windowTitle } from '../../shared/meetingState.ts';
import { autopilotProgress } from '../../shared/autopilotState.ts';
import { isComposeShortcut, screenShortcut } from '../../shared/listNav.ts';

type Screen = 'meeting' | 'approvals' | 'board' | 'reports' | 'people';
type Theme = 'dark' | 'light';

const SCREENS: { id: Screen; icon: string; label: string }[] = [
  { id: 'meeting', icon: 'chat', label: 'nav.meeting' },
  { id: 'approvals', icon: 'inbox', label: 'nav.approvals' },
  { id: 'board', icon: 'board', label: 'nav.board' },
  { id: 'reports', icon: 'doc', label: 'nav.reports' },
  { id: 'people', icon: 'people', label: 'nav.people' },
];

function load<T extends string>(key: string, fallback: T, allowed: readonly T[]): T {
  try {
    const v = localStorage.getItem(key) as T | null;
    return v && allowed.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, v: string) {
  try {
    localStorage.setItem(key, v);
  } catch {
    // 저장 못 해도 동작에는 지장 없음
  }
}

export function App() {
  const [tone, setTone] = useState<Tone>(() => load('tone', 'corp', ['easy', 'mid', 'corp'] as const));
  const [theme, setTheme] = useState<Theme>(() => load('theme', 'dark', ['dark', 'light'] as const));
  const [screen, setScreen] = useState<Screen>('meeting');
  /** 이번 실행에서 받은 실시간 이벤트 (회의 id별) */
  const [live, setLive] = useState<Record<string, MeetingEvent[]>>({});

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    save('theme', theme);
  }, [theme]);
  useEffect(() => {
    save('tone', tone);
  }, [tone]);

  // Ctrl+1~5: 다섯 화면 바로 가기 (글 쓰는 칸에서는 무시)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      const typing = Boolean(el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)));
      const i = screenShortcut(e, SCREENS.length, typing);
      if (i === null) return;
      e.preventDefault();
      setScreen(SCREENS[i]!.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const off = api.onMeetingEvent((id, e) => setLive((prev) => ({ ...prev, [id]: [...(prev[id] ?? []), e] })));
    return () => {
      off();
    };
  }, []);

  const beginLive = useCallback((id: string) => setLive((prev) => ({ ...prev, [id]: prev[id] ?? [] })), []);

  /** 회의 목록 (결재함·메뉴 배지가 같이 쓴다): 회의가 시작·끝날 때, 결재 후, 1분마다(보류 시각 지남) 새로 읽는다 */
  const [meetings, setMeetings] = useState<MeetingSummary[]>([]);
  const refreshMeetings = useCallback(() => api.listMeetings().then(setMeetings), []);
  const lifecycle = Object.values(live)
    .flat()
    .filter((e) => /^meeting\.(started|ended|failed|aborted)$/.test(e.type)).length;
  useEffect(() => {
    void refreshMeetings();
  }, [lifecycle, refreshMeetings]);
  useEffect(() => {
    const timer = setInterval(() => void refreshMeetings(), 60_000);
    return () => clearInterval(timer);
  }, [refreshMeetings]);
  const pendingCount = meetings.filter((m) => m.status === 'pending').length;

  /** 화면 사이 이동: 결재함의 한 건 / 회의실의 한 회의 */
  // n: 같은 건을 다시 열어도 다시 고르게 하는 표식 (여는 요청마다 한 번만 적용)
  const [approvalTarget, setApprovalTarget] = useState<{ id: string; n: number } | null>(null);
  // n: 같은 회의를 다시 열어도 다시 고르게 하는 표식
  const [meetingTarget, setMeetingTarget] = useState<{ id: string; n: number } | null>(null);
  const openApproval = useCallback((id: string) => {
    setApprovalTarget({ id, n: Date.now() });
    setScreen('approvals');
  }, []);
  const openMeeting = useCallback((id: string) => {
    setMeetingTarget({ id, n: Date.now() });
    setScreen('meeting');
  }, []);
  useEffect(() => {
    const off = api.onOpenApproval(openApproval);
    return () => {
      off();
    };
  }, [openApproval]);

  /** 자율 모드 상태 (메인 프로세스에서 이어 받음) */
  const [autopilot, setAutopilot] = useState<AutopilotStatus>({ running: false, events: [] });
  useEffect(() => {
    void api.autopilotStatus().then(setAutopilot);
    const off = api.onAutopilotEvent((e) =>
      setAutopilot((s) => ({
        running: e.type === 'autopilot.stopped' ? false : e.type === 'autopilot.started' ? true : s.running,
        events: [...s.events, e],
      })),
    );
    return () => {
      off();
    };
  }, []);

  /** 회사 설정: undefined = 읽는 중, null = 아직 없음(첫 실행 가이드) */
  const [company, setCompany] = useState<Company | null | undefined>(undefined);
  useEffect(() => {
    void api.getCompany().then(setCompany);
  }, []);

  const liveId = liveMeetingId(meetings, live);
  const running = runningNow({ liveId, liveEvents: liveId ? live[liveId] : undefined, autopilot: { running: autopilot.running, paused: autopilot.running && autopilotProgress(autopilot.events).paused } });

  // Ctrl+Shift+P: 어느 화면에서나 지금 돌고 있는 일을 멈추거나 이어 간다 (결과는 메뉴 아래 안내로)
  // Ctrl+K: 진행 중인 회의를 열고 지시 입력칸으로 바로 간다
  const [notice, setNotice] = useState('');
  const pauseRef = useRef<ReturnType<typeof pauseToggle>>(null);
  const liveRef = useRef(liveId);
  liveRef.current = liveId;
  pauseRef.current = pauseToggle({ liveId, liveEvents: liveId ? live[liveId] : undefined, autopilot: { running: autopilot.running, paused: autopilot.running && autopilotProgress(autopilot.events).paused } });
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const say = (text: string) => {
      setNotice(text);
      clearTimeout(timer);
      timer = setTimeout(() => setNotice(''), 5000);
    };
    const onKey = (e: KeyboardEvent) => {
      if (isComposeShortcut(e)) {
        e.preventDefault();
        const id = liveRef.current;
        if (!id) return say('진행 중인 회의가 없습니다 · 회의실에서 안건을 올리면 지시할 수 있습니다');
        openMeeting(id);
        // 화면이 바뀐 뒤 입력칸이 생기면 초점을 준다 (판정 중이면 입력칸이 잠겨 있다)
        let tries = 0;
        const focus = () => {
          const el = document.querySelector<HTMLTextAreaElement>('.composer-box textarea');
          if (el && !el.disabled) return el.focus();
          if (++tries < 20) return void setTimeout(focus, 50);
          say('지금은 지시를 받을 수 없는 단계입니다 (판정·저장 중)');
        };
        focus();
        return;
      }
      if (!e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey || e.key.toLowerCase() !== 'p') return;
      e.preventDefault();
      const p = pauseRef.current;
      if (!p) return say('지금 멈출 회의나 자율 모드가 없습니다');
      const what = p.target === 'autopilot' ? '자율 모드' : '회의';
      const run = p.target === 'autopilot' ? api.controlAutopilot({ type: p.action }) : api.controlMeeting(p.id, { type: p.action });
      run.then(
        () => say(p.action === 'pause' ? `${what}를 일시정지했습니다${p.target === 'autopilot' ? ' (진행 중 회의 포함)' : ''} · Ctrl+Shift+P로 재개` : `${what}를 다시 이어 갑니다`),
        (err: unknown) => say(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err)),
      );
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      clearTimeout(timer);
    };
  }, [openMeeting]);

  // 창 제목(작업 표시줄·Alt+Tab)에도 결재 대기와 돌고 있는 일을 보인다
  const title = windowTitle(pendingCount, running);
  useEffect(() => {
    document.title = title;
  }, [title]);

  if (company === undefined) return <div className="app-loading" aria-busy="true" />;
  if (company === null)
    return (
      <ToneProvider tone={tone}>
        <Onboarding
          onDone={(c) => {
            setCompany(c);
            setScreen('meeting');
          }}
        />
      </ToneProvider>
    );

  return (
    <ToneProvider tone={tone}>
      <div className="app">
        <Nav screen={screen} onScreen={setScreen} tone={tone} onTone={setTone} theme={theme} onTheme={setTheme} counts={{ approvals: pendingCount }} running={running} notice={notice} />
        {screen === 'meeting' ? (
          <MeetingRoom live={live} onLiveStart={beginLive} company={company} autopilot={autopilot} target={meetingTarget} onApprove={openApproval} />
        ) : screen === 'approvals' ? (
          <Approvals list={meetings} target={approvalTarget} onChanged={refreshMeetings} onOpenMeeting={openMeeting} />
        ) : screen === 'board' ? (
          <Board company={company} pendingApprovals={pendingCount} onOpenMeeting={openMeeting} onOpenApprovals={() => setScreen('approvals')} />
        ) : screen === 'reports' ? (
          <Reports onOpenMeeting={openMeeting} onOpenApproval={openApproval} />
        ) : (
          <PeopleSettings company={company} onSaved={setCompany} onRerunGuide={() => setCompany(null)} tone={tone} onTone={setTone} theme={theme} onTheme={setTheme} />
        )}
      </div>
    </ToneProvider>
  );
}

function Nav(p: {
  screen: Screen;
  onScreen: (s: Screen) => void;
  tone: Tone;
  onTone: (t: Tone) => void;
  theme: Theme;
  onTheme: (t: Theme) => void;
  /** 메뉴 옆 배지 (결재 대기 수 등) */
  counts?: Partial<Record<Screen, number>>;
  /** 회의실 메뉴 옆: 지금 돌고 있는 회의·자율 모드 */
  running?: { label: string; paused: boolean } | null;
  /** 단축키로 멈춤·재개한 결과 안내 */
  notice?: string;
}) {
  const t = useT();
  return (
    <nav className="nav" aria-label="주 메뉴">
      <div className="brand">
        <span className="brand-mark">
          <Icon name="logo" />
        </span>
        <span>
          <b>AI 회사</b>
          <small>{isPreview ? '미리보기' : '임시 이름'}</small>
        </span>
      </div>
      <ul className="nav-list">
        {SCREENS.map((s, i) => (
          <li key={s.id}>
            <button className="nav-item" aria-current={p.screen === s.id ? 'page' : undefined} onClick={() => p.onScreen(s.id)} title={`${t(s.label)} (Ctrl+${i + 1})`} aria-keyshortcuts={`Control+${i + 1}`}>
              <Icon name={s.icon} />
              <span>{t(s.label)}</span>
              {s.id === 'meeting' && p.running && (
                <span className={`nav-live${p.running.paused ? ' paused' : ''}`}>
                  <span className="dot" aria-hidden="true" />
                  {p.running.label}
                </span>
              )}
              {(p.counts?.[s.id] ?? 0) > 0 && (
                <span className="badge" aria-label={`${p.counts![s.id]}건 대기`}>
                  {p.counts![s.id]}
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
      <p className="nav-notice" role="status" aria-live="polite">
        {p.notice}
      </p>
      <div className="nav-foot">
        <div>
          <span className="field-label">말투</span>
          <div className="seg" role="group" aria-label="말투">
            {(['easy', 'mid', 'corp'] as const).map((k) => (
              <button key={k} aria-pressed={p.tone === k} onClick={() => p.onTone(k)}>
                {{ easy: '쉬운 말', mid: '중간', corp: '회사 용어' }[k]}
              </button>
            ))}
          </div>
        </div>
        <div>
          <span className="field-label">테마</span>
          <div className="seg" role="group" aria-label="테마">
            <button aria-pressed={p.theme === 'dark'} onClick={() => p.onTheme('dark')}>
              <Icon name="moon" sm />
              어두움
            </button>
            <button aria-pressed={p.theme === 'light'} onClick={() => p.onTheme('light')}>
              <Icon name="sun" sm />
              밝음
            </button>
          </div>
        </div>
        <div className="owner">
          <span className="avatar sm">나</span>
          <span>
            <b>{t('owner')}</b>
            <small>yjh2960</small>
          </span>
        </div>
      </div>
    </nav>
  );
}
