import { useEffect, useMemo, useState } from 'react';
import { autopilotProgress } from '../../shared/autopilotState.ts';
import { buildView, liveMeetingId, visibleInGroup } from '../../shared/meetingState.ts';
import type { AutopilotStatus, Company, MeetingEvent, MeetingSummary } from '../../shared/types.ts';
import { AutopilotPanel } from './AutopilotPanel.tsx';
import { api, isPreview } from './api.ts';
import { MeetingDetail } from './MeetingDetail.tsx';
import { NewMeeting } from './NewMeeting.tsx';
import { hhmm, Icon, mmdd, onListKeys, useT } from './ui.tsx';

const GROUPS: { key: string; label: string; match: MeetingSummary['status'][]; fold?: boolean }[] = [
  { key: 'live', label: 'group.live', match: ['live'] },
  { key: 'pending', label: 'pending', match: ['pending', 'held'] },
  // 처리됨·중단은 쌓이기만 하므로 최근 것만 보이고 나머지는 "더 보기"
  { key: 'handled', label: 'handled', match: ['approved', 'changes', 'rejected'], fold: true },
  { key: 'failed', label: 'group.failed', match: ['failed', 'aborted', 'broken'], fold: true },
];
const FOLD_AT = 6;

export function MeetingRoom({
  live,
  onLiveStart,
  company,
  autopilot,
  target,
  onApprove,
}: {
  live: Record<string, MeetingEvent[]>;
  onLiveStart: (id: string) => void;
  company: Company;
  autopilot: AutopilotStatus;
  /** 결재함 등에서 넘어와 열 회의 */
  target?: { id: string; n: number } | null;
  onApprove: (id: string) => void;
}) {
  const t = useT();
  const apPaused = autopilot.running && autopilotProgress(autopilot.events).paused;
  const [list, setList] = useState<MeetingSummary[]>([]);
  const [selected, setSelected] = useState<string | 'new' | 'autopilot' | null>(null);
  const [stored, setStored] = useState<MeetingEvent[]>([]);
  // 목록 찾기와 접힌 묶음 펼치기
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const shownList = q.trim() ? list.filter((m) => m.topic.toLowerCase().includes(q.trim().toLowerCase())) : list;

  const refresh = () => void api.listMeetings().then(setList);
  useEffect(() => {
    refresh();
  }, []);

  // 회의가 시작·종료되면 목록을 새로 읽는다
  const lifecycle = Object.values(live)
    .flat()
    .filter((e) => e.type === 'meeting.started' || e.type === 'meeting.ended' || e.type === 'meeting.failed' || e.type === 'meeting.aborted').length;
  useEffect(() => {
    refresh();
  }, [lifecycle]);

  useEffect(() => {
    if (target) setSelected(target.id);
  }, [target]);

  // 처음 열면 진행 중인 회의를, 없으면 가장 최근 회의를 보여준다
  useEffect(() => {
    if (selected === null && list.length) setSelected(liveMeetingId(list, live) ?? list[0]!.id);
  }, [list, selected, live]);

  // 지난 회의는 기록 파일에서 읽는다 (이번 실행에서 시작한 회의는 실시간 이벤트를 쓴다)
  useEffect(() => {
    if (!selected || selected === 'new' || selected === 'autopilot' || live[selected]) return;
    let gone = false;
    void api.meetingEvents(selected).then((ev) => !gone && setStored(ev));
    return () => {
      gone = true;
    };
  }, [selected, live]);

  const events = selected && selected !== 'new' && selected !== 'autopilot' ? (live[selected] ?? stored) : [];
  const view = useMemo(() => buildView(events), [events]);
  const liveId = liveMeetingId(list, live);

  return (
    <section className="screen screen-meeting active" aria-label={t('nav.meeting')}>
      <aside className="list">
        <div className="list-head">
          <h2>{t('nav.meeting')}</h2>
          <button className="btn sm primary" onClick={() => setSelected('new')} disabled={Boolean(liveId) || autopilot.running} title={autopilot.running ? '자율 모드를 멈추면 직접 안건을 올릴 수 있습니다' : liveId ? '진행 중인 회의가 끝나면 새 안건을 올릴 수 있습니다' : undefined}>
            <Icon name="plus" sm />
            {t('agenda.new')}
          </button>
        </div>
        <button className={`autopilot-strip${autopilot.running ? (apPaused ? ' paused' : ' on') : ''}`} aria-pressed={selected === 'autopilot'} onClick={() => setSelected('autopilot')}>
          <Icon name={apPaused ? 'pause' : 'refresh'} sm />
          <span>{autopilot.running ? (apPaused ? '자율 모드 일시정지' : '자율 모드 진행 중') : '자율 모드'}</span>
          {autopilot.running && !apPaused && <span className="typing" aria-hidden="true"><i /><i /><i /></span>}
          <span className="strip-note">{autopilot.running ? '열기' : '꺼짐'}</span>
        </button>
        {isPreview && <p className="preview-note">{t('mock.banner')}</p>}
        {list.length > 5 && (
          <label className="search-box list-search">
            <Icon name="search" sm />
            <input className="text" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="안건 찾기" aria-label="회의 찾기" />
          </label>
        )}
        <div className="list-body" onKeyDown={onListKeys}>
          {!list.length && <p className="muted" style={{ padding: '8px 10px', fontSize: 13 }}>{t('meetings.empty')}</p>}
          {list.length > 0 && !shownList.length && <p className="muted list-note">"{q}"가 들어간 안건이 없습니다.</p>}
          {GROUPS.map((g) => {
            const all = shownList.filter((m) => g.match.includes(m.id === liveId ? 'live' : m.status));
            if (!all.length) return null;
            const items = visibleInGroup(all, { fold: g.fold, open: open[g.key], searching: Boolean(q), selected, limit: FOLD_AT });
            return (
              <div key={g.key} style={{ display: 'contents' }}>
                <div className="list-group">
                  {t(g.label)} <span className="count">{all.length}</span>
                </div>
                {items.map((m) => (
                  <button key={m.id} className="row" aria-selected={selected === m.id} onClick={() => setSelected(m.id)}>
                    <span className="row-top">
                      {m.id === liveId && <span className="dot c-ok" aria-hidden="true" />}
                      <span className="row-title">{m.topic}</span>
                    </span>
                    <span className="row-sub">
                      {mmdd(m.startedAt)} {hhmm(m.startedAt)} · {m.rounds}
                      {t('round.n')}
                      {m.adopted ? ` · ${t('adopted')} ${m.adopted}` : ''}
                      {m.status === 'pending' && <span className="tag warn">{t('pending')}</span>}
                      {m.status === 'held' && <span className="tag outline">{t('hold')}</span>}
                      {m.status === 'approved' && <span className="tag ok">{t('approve')}</span>}
                      {m.status === 'changes' && <span className="tag warn">{t('revise')}</span>}
                      {m.status === 'rejected' && <span className="tag danger">{t('reject')}</span>}
                      {m.revisionOf && <span className="tag outline">재회의</span>}
                      {m.origin === 'autopilot' && <span className="tag outline">자율</span>}
                      {m.mode === 'task' && <span className="tag outline">맡김</span>}
                    </span>
                  </button>
                ))}
                {g.fold && all.length > FOLD_AT && !q && (
                  <button className="more-link" onClick={() => setOpen((o) => ({ ...o, [g.key]: !o[g.key] }))}>
                    {open[g.key] ? '최근 것만 보기' : `이전 ${all.length - items.length}개 더 보기`}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </aside>

      {selected === 'autopilot' ? (
        <AutopilotPanel status={autopilot} company={company} liveId={liveId} onOpenMeeting={(id) => setSelected(id)} />
      ) : selected === 'new' ? (
        <NewMeeting
          company={company}
          onCancel={() => setSelected(list[0]?.id ?? null)}
          onStarted={(id) => {
            onLiveStart(id);
            setSelected(id);
            refresh();
          }}
        />
      ) : selected ? (
        <MeetingDetail key={selected} id={selected} view={view} isLive={selected === liveId} status={list.find((m) => m.id === selected)?.status} onApprove={() => onApprove(selected)}
          onStarted={(id) => {
            onLiveStart(id);
            setSelected(id);
            refresh();
          }}
        />
      ) : (
        <div className="empty">
          <Icon name="chat" />
          <p>{t('meetings.empty')}</p>
          <p className="muted">자율 모드를 켜면 메인 AI가 안건을 직접 찾아 회의를 엽니다.</p>
          <div className="inline">
            <button className="btn primary" onClick={() => setSelected('autopilot')}>
              <Icon name="refresh" sm />
              자율 모드 열기
            </button>
            <button className="btn" onClick={() => setSelected('new')}>
              <Icon name="plus" sm />
              {t('agenda.new')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
