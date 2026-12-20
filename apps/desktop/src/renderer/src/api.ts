import { approvalState, UNDO_MS, validateRequest } from '../../shared/approval.ts';
import { IMPLEMENTER_KINDS } from '../../shared/companyDefaults.ts';
import { isDriveRoot, validateCompanyShape, validateProjectFolder } from '../../shared/companyRules.ts';
import { autopilotReport } from '../../shared/autopilotState.ts';
import { snippet } from '../../shared/markdown.ts';
import { buildView } from '../../shared/meetingState.ts';
import { applyTicketAction, cancelForMeeting, ticketsFromApproval } from '../../shared/tickets.ts';
import { meetingUsage, summarizeUsage } from '../../shared/usage.ts';
import type { ApprovalEntry, AutopilotEvent, BrowserLoginStatus, Company, DesktopApi, DocDetail, MeetingEvent, MeetingSummary, NotifyPrefs, StartOptions, TaskStartOptions, Ticket } from '../../shared/types.ts';
import sample from '../fixtures/sample-meeting.json';

declare global {
  interface Window {
    api?: DesktopApi;
  }
}

/**
 * 브라우저에서 화면만 띄울 때 쓰는 가짜 API: 실제 AI를 부르지 않고 기록된 회의(fixtures)를 다시 보여준다.
 * Electron 안에서는 preload가 넣어 준 window.api를 쓴다.
 */
function createMockApi(): DesktopApi {
  const listeners = new Set<(id: string, e: MeetingEvent) => void>();
  const workListeners = new Set<() => void>();
  let workTimer: ReturnType<typeof setTimeout> | undefined;
  const store = new Map<string, MeetingEvent[]>([['20261220-013806-meeting', sample as MeetingEvent[]]]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let liveId: string | undefined;
  // 미리보기 일시정지: 멈춘 동안 다음 재생 단계를 잡아 둔다
  let mockPaused = false;
  let resumeNext: (() => void) | undefined;
  // 미리보기에서는 새로고침해도 가이드를 다시 거치지 않게 탭이 열려 있는 동안만 기억한다
  let company: Company | null = (() => {
    try {
      return JSON.parse(sessionStorage.getItem('preview.company') ?? 'null') as Company | null;
    } catch {
      return null;
    }
  })();
  const apListeners = new Set<(e: AutopilotEvent) => void>();
  let apEvents: AutopilotEvent[] = [];
  let apRunning = false;
  let apPaused = false;
  let apFinish = false;
  let apStartedAt = 0;
  const apEmit = (type: string, data: Record<string, unknown> = {}) => {
    const e = { ts: new Date().toISOString(), type, ...data };
    apEvents = [...apEvents, e];
    apListeners.forEach((l) => l(e));
  };

  // 미리보기 결재 이력 (실제 앱은 회의 폴더의 approval.json)
  const approvals = new Map<string, ApprovalEntry[]>();
  let tickets: Ticket[] = [];
  let notify: NotifyPrefs = { approval: true, reminder: true, autopilot: true };
  // 미리보기 AI 브라우저 로그인: 창을 열면 3초 뒤 대표가 창을 닫은 것으로 친다
  let browserLogin: BrowserLoginStatus = { saved: false, sites: [] };
  const summary = (id: string): MeetingSummary => {
    const events = store.get(id) ?? [];
    const a = approvalState(approvals.get(id) ?? []);
    const started = events.find((e) => e.type === 'meeting.started');
    const ended = events.some((e) => e.type === 'meeting.ended');
    const aborted = events.some((e) => e.type === 'meeting.aborted');
    const verdict = events.find((e) => e.type === 'verdict')?.verdict as { adopted?: string } | undefined;
    return {
      id,
      topic: (started?.agenda as { topic: string })?.topic ?? id,
      startedAt: started?.ts ?? '',
      status: ended ? a.status : aborted ? 'aborted' : id === liveId ? 'live' : 'broken',
      rounds: events.filter((e) => e.type === 'round.started').length,
      adopted: verdict?.adopted,
      origin: (started?.agenda as { origin?: string })?.origin,
      endedAt: events.find((e) => e.type === 'meeting.ended')?.ts,
      ...(ended && a.last ? { approval: a.last } : {}),
      ...((started?.agenda as { revisionOf?: string })?.revisionOf ? { revisionOf: (started!.agenda as { revisionOf: string }).revisionOf } : {}),
      ...((started?.agenda as { mode?: string })?.mode === 'task' ? { mode: 'task' as const } : {}),
    };
  };

  /** 미리보기 맡기기: 메인 지시 → 직원 결과 → 검토(한 명은 다시) → 다시 낸 결과 → 통과 → 보고 */
  const taskScript = (o: TaskStartOptions): MeetingEvent[] => {
    const ws = o.workers.map((w, i) => ({ id: `worker-${i + 1}`, name: w.name, kind: w.spec.split(':')[0]!, model: w.spec.split(':').slice(1).join(':'), role: w.role }));
    const [kind, ...model] = o.chair.split(':');
    const call = (participantId: string, purpose: string) => ({ type: 'agent.call', participantId, purpose, ms: 1200, ok: true, usage: null });
    const second = ws[1] ?? ws[0]!;
    const ev = (e: Record<string, unknown>) => ({ ts: '', ...e }) as MeetingEvent;
    // Claude·Gemini·Codex 중 첫 직원이 코드 담당 (실제 앱은 메인이 고르고, 프로젝트가 git 저장소일 때만)
    const coder = ws.find((w) => IMPLEMENTER_KINDS.includes(w.kind))?.id;
    const code = { files: [{ path: 'apps/desktop/src/renderer/src/Approvals.tsx', added: 3, removed: 1 }], diff: '@@ -460,1 +460,3 @@\n-  {t(\'hold\')}\n+  {t(\'hold\')}\n+  <small>다시 알림 시각 고르기</small>', commit: 'abc1234' };
    const work = { dir: 'C:\\ai\\runs\\work\\preview', branch: 'ai-task/preview', base: '0000000' };
    return [
      ev({ type: 'meeting.started', agenda: { topic: o.topic.trim(), constraints: o.constraints.map((c) => c.trim()).filter(Boolean), readableDir: o.readFiles ? o.project : undefined, origin: 'owner', mode: 'task', ...(o.browser ? { browser: o.browser } : {}) }, maxRounds: o.maxRevisions + 1, minRounds: 1, maxCalls: o.maxCalls, chair: { id: 'chair', name: `${kind} (${model.join(':')})`, kind, model: model.join(':') }, debaters: ws, labels: {} }),
      ev(call('chair', 'plan')),
      ev({ type: 'task.plan', plan: { goal: '(미리보기) 대표님께 드릴 정리표', assignments: ws.map((w) => ({ to: w.id, instruction: w.id === coder ? `(미리보기) ${w.name}에게 맡긴 코드 수정` : `(미리보기) ${w.name}에게 맡긴 조사`, deliverable: '표', ...(w.id === coder ? { kind: 'code' } : {}) })), acceptance: ['파일·줄 근거가 있다'] } }),
      ev({ type: 'round.started', round: 1 }),
      ...(coder ? [ev({ type: 'task.code', participantId: coder, ...work })] : []),
      ...ws.flatMap((w) => [ev(call(w.id, w.id === coder ? 'code:1' : 'work:1')), ev({ type: 'task.result', participantId: w.id, round: 1, text: w.id === coder ? '## 요약\n- (미리보기) 보류 단추 옆에 다시 알림 안내를 붙였습니다\n- 테스트는 메인이 확인\n\n## 한 일\n- 보류 단추 아래에 작은 안내 문구 추가\n## 바꾼 파일\n- apps/desktop/src/renderer/src/Approvals.tsx\n## 확인 방법\n- 결재함에서 보류를 눌러 본다\n## 남은 일·대표 결재 필요\n- 없음' : `## 요약\n- (미리보기) ${w.name}의 조사 결론: 문구 3곳을 바꾸면 됨\n- 근거${w === second ? ' 줄 번호 없음' : ': App.tsx:10'}\n\n## 자세히\n| 화면 | 지금 문구 | 바꿀 문구 |\n|---|---|---|\n| 결재함 | 보류 | 나중에 다시 보기 |\n| 회의실 | 안건 상정 | 회의 열기 |\n| 업무 보드 | 대기 | 할 일 |\n\n(미리보기) 각 화면을 열어 실제 문구를 확인했고, 바꾸면 처음 쓰는 대표도 바로 알아볼 수 있습니다.`, ...(w.id === coder ? { code } : {}) })]),
      ev(call('chair', 'review:1')),
      ev({ type: 'task.review', round: 1, reviews: ws.map((w) => (w === second && ws.length > 1 ? { to: w.id, verdict: 'revise', feedback: '근거에 파일과 줄 번호를 넣어서 다시 고쳐' } : { to: w.id, verdict: 'accept', feedback: '기준에 맞음', ...(w.id === coder ? { checks: ['npm test: 통과 (미리보기)', 'npx tsc --noEmit: 오류 없음 (미리보기)'] } : {}) })) }),
      ...(ws.length > 1
        ? [ev({ type: 'round.started', round: 2 }), ev(call(second.id, 'work:2')), ev({ type: 'task.result', participantId: second.id, round: 2, text: `## 요약\n- (미리보기) ${second.name}가 근거 줄 번호를 넣어 다시 냈습니다 (ui.tsx:40)\n\n## 자세히\n- 결재함: Approvals.tsx:460\n- 회의실: MeetingRoom.tsx:41\n- 업무 보드: Board.tsx:507` }), ev(call('chair', 'review:2')), ev({ type: 'task.review', round: 2, reviews: [{ to: second.id, verdict: 'accept', feedback: '이제 근거가 있음', ...(second.id === coder ? { checks: ['npm test: 통과 (미리보기)', 'npx tsc --noEmit: 오류 없음 (미리보기)'] } : {}) }] })]
        : []),
      ev(call('chair', 'final')),
      ev({ type: 'verdict', verdict: { conclusion: '(미리보기) 직원 결과를 모아 정리했습니다.', todo_draft: ['(미리보기) 정리표대로 문구 고치기'] }, report: { summary: '(미리보기) 직원 결과를 모아 정리했습니다.', result: '| 화면 | 바꿀 문구 |\n|---|---|\n| 결재함 | (미리보기) |', open_issues: [], owner_actions: ['(미리보기) 정리표대로 문구 고치기'] }, ...(coder ? { work: { ...work, commit: code.commit, files: code.files } } : {}) }),
      ev({ type: 'meeting.ended', rounds: ws.length > 1 ? 2 : 1, calls: 0, decisionFile: '' }),
    ];
  };

  const mock: DesktopApi = {
    info: async () => ({ repoRoot: 'C:\\ai', runsDir: 'C:\\ai\\runs', defaultProject: 'C:\\ai' }),
    listMeetings: async () => [...store.keys()].sort().reverse().map(summary),
    meetingEvents: async (id) => store.get(id) ?? [],
    startMeeting: async (opts: StartOptions | TaskStartOptions) => {
      if (liveId) throw new Error('이미 진행 중인 회의가 있습니다');
      const id = `${Date.now()}-preview`;
      liveId = id;
      store.set(id, []);
      const script = opts.mode === 'task' ? taskScript(opts) : (sample as MeetingEvent[]).map((e) =>
        e.type === 'meeting.started'
          ? {
              ...e,
              agenda: {
                ...(e.agenda as object),
                topic: opts.topic.trim(),
                constraints: opts.constraints.map((c) => c.trim()).filter(Boolean),
                origin: opts.origin ?? 'owner',
                ...(opts.why ? { why: opts.why } : {}),
                ...(opts.revisionOf ? { revisionOf: opts.revisionOf } : {}),
                ...(opts.browser ? { browser: opts.browser } : {}),
              },
            }
          : e,
      );
      let i = 0;
      const next = () => {
        if (liveId !== id || i >= script.length) {
          liveId = undefined;
          mockPaused = false;
          return;
        }
        if (mockPaused) {
          resumeNext = next;
          return;
        }
        const e = { ...script[i++]!, ts: new Date().toISOString() };
        store.get(id)!.push(e);
        listeners.forEach((l) => l(id, e));
        timer = setTimeout(next, e.type === 'agent.call' ? 250 : 900);
      };
      timer = setTimeout(next, 300);
      return { id };
    },
    rerunMeeting: async (id) => {
      if (liveId) throw new Error('이미 진행 중인 회의가 있습니다');
      const events = store.get(id) ?? [];
      if (events.some((e) => e.type === 'meeting.ended')) throw new Error('끝난 회의는 결재함의 수정 요청으로 다시 엽니다');
      const agenda = events.find((e) => e.type === 'meeting.started')?.agenda as { topic: string; constraints: string[] };
      return mock.startMeeting({ topic: agenda.topic, constraints: agenda.constraints, debaters: [], chair: '', maxRounds: 2, minRounds: 1, maxCalls: 20, project: '', readFiles: true, revisionOf: id });
    },
    controlMeeting: async (id, a) => {
      if (id !== liveId) throw new Error('진행 중인 회의가 아닙니다');
      const events = store.get(id)!;
      const push = (type: string, data: Record<string, unknown>) => {
        const e = { ts: new Date().toISOString(), type, ...data };
        events.push(e);
        listeners.forEach((l) => l(id, e));
      };
      const round = events.filter((e) => e.type === 'round.started').length;
      switch (a.type) {
        case 'instruct':
          push('owner.instruction', { text: a.text.trim(), round });
          return;
        case 'ask':
          push('owner.question', { to: a.to, text: a.text.trim(), round });
          setTimeout(() => {
            if (liveId === id) push('owner.answer', { from: a.to, question: a.text.trim(), text: '(미리보기 답변) 실제 앱에서는 이 직원이 질문에 바로 답합니다.' });
          }, 1500);
          return;
        case 'add_round': {
          const started = Number(events.find((e) => e.type === 'meeting.started')?.maxRounds ?? 2);
          push('owner.round_added', { maxRounds: started + events.filter((e) => e.type === 'owner.round_added').length + 1, minRounds: round + 1 });
          return;
        }
        case 'conclude':
          push('owner.conclude', { round });
          return;
        case 'pause':
          if (!mockPaused) {
            mockPaused = true;
            push('owner.paused', { round });
          }
          return;
        case 'resume':
          if (mockPaused) {
            mockPaused = false;
            push('owner.resumed', { round });
            const f = resumeNext;
            resumeNext = undefined;
            if (f) timer = setTimeout(f, 300);
          }
          return;
      }
    },
    decide: async (id, r) => {
      validateRequest(r);
      const events = store.get(id) ?? [];
      if (!events.some((e) => e.type === 'meeting.ended')) throw new Error('끝난 회의만 결재할 수 있습니다');
      const history = approvals.get(id) ?? [];
      const st = approvalState(history).status;
      if (st !== 'pending' && st !== 'held') throw new Error('이미 결재한 회의입니다. 바꾸려면 먼저 결재를 취소하세요');
      const entry: ApprovalEntry = { decision: r.decision, at: new Date().toISOString() };
      if (r.comment?.trim()) entry.comment = r.comment.trim();
      if (r.decision === 'held') entry.remindAt = new Date(r.remindAt!).toISOString();
      if (r.decision === 'changes') {
        const started = events.find((e) => e.type === 'meeting.started')!;
        const agenda = started.agenda as { topic: string; constraints: string[] };
        entry.followUpId = (
          await mock.startMeeting({ topic: agenda.topic, constraints: [...agenda.constraints, `대표 수정 요청: ${entry.comment}`], debaters: [], chair: '', maxRounds: 2, minRounds: 1, maxCalls: 20, project: '', readFiles: true, revisionOf: id })
        ).id;
      }
      approvals.set(id, [...history, entry]);
      if (entry.decision === 'approved') {
        const v = buildView(events);
        tickets = ticketsFromApproval(tickets, id, v.agenda?.topic ?? '', (v.verdict?.todo_draft ?? []).map(String), entry.at);
      }
      return entry;
    },
    undoDecision: async (id) => {
      const history = approvals.get(id) ?? [];
      const last = history.at(-1);
      if (!last || last.decision === 'undone') throw new Error('되돌릴 결재가 없습니다');
      if (Date.now() - new Date(last.at).getTime() > UNDO_MS) throw new Error('결재 후 10분이 지나 되돌릴 수 없습니다');
      const entry: ApprovalEntry = { decision: 'undone', at: new Date().toISOString() };
      approvals.set(id, [...history, entry]);
      if (last.decision === 'approved') tickets = cancelForMeeting(tickets, id, entry.at);
      if (last.decision === 'changes' && last.followUpId && liveId === last.followUpId) await mock.stopMeeting();
      return entry;
    },
    decisionDoc: async (id) => {
      const s0 = summary(id);
      return `# 결정 문서 — ${s0.topic}\n\n(미리보기) 실제 앱에서는 회의 폴더의 decision.md 전문이 여기에 보입니다.`;
    },
    onOpenApproval: () => () => {},
    getNotifyPrefs: async () => notify,
    setNotifyPrefs: async (p) => (notify = { ...p }),
    listDocs: async (query = '') => {
      const q = query.trim().toLowerCase();
      const docs: DocDetail[] = [];
      for (const id of store.keys()) {
        const s0 = summary(id);
        if (!['pending', 'held', 'approved', 'changes', 'rejected'].includes(s0.status)) continue;
        const v = buildView(store.get(id)!);
        const conclusion = v.verdict?.conclusion ?? '';
        docs.push({ id: `decision:${id}`, kind: 'decision', title: s0.topic, summary: conclusion.slice(0, 140), at: s0.endedAt ?? s0.startedAt, author: v.chair?.name ?? '의장', status: s0.status, meetingId: id, markdown: `# 결정 문서 — ${s0.topic}\n\n## 결론\n${conclusion}\n\n(미리보기: 실제 앱에서는 decision.md 전문이 보입니다)` });
      }
      if (apEvents.length) {
        const r = autopilotReport(apEvents, apRunning);
        docs.push({ id: 'autopilot:preview', kind: 'autopilot', title: r.title, summary: r.summary, at: r.at, author: '메인 AI', markdown: r.markdown });
      }
      docs.push({ id: 'report:2026-12-20-morning.md', kind: 'report', title: '아침 보고 — 2026-12-20', summary: '대표님이 주무시는 동안 한 일과, 결재가 필요한 일을 정리했습니다.', at: '2026-12-20T00:00:00.000Z', author: '2026-12-20-morning.md', markdown: '# 아침 보고 — 2026-12-20\n\n(미리보기: 실제 앱에서는 reports 폴더의 보고서 전문이 보입니다)' });
      return docs
        .filter((d) => !q || `${d.title}\n${d.summary}\n${d.markdown}`.toLowerCase().includes(q))
        .map(({ markdown, ...d }) => (q ? { ...d, match: snippet(`${d.title}\n${d.summary}\n${markdown}`, q) } : d))
        .sort((a, b) => b.at.localeCompare(a.at));
    },
    readDoc: async (id) => {
      const all = await mock.listDocs();
      const d = all.find((x) => x.id === id);
      if (!d) throw new Error('문서를 찾을 수 없습니다');
      // 본문은 목록을 만들 때와 같은 방법으로 다시 만든다
      const v = d.meetingId ? buildView(store.get(d.meetingId)!) : undefined;
      const markdown =
        d.kind === 'decision'
          ? `# 결정 문서 — ${d.title}\n\n## 결론\n${v?.verdict?.conclusion ?? ''}\n\n## 가장 강한 반대 의견\n${v?.verdict?.strongest_dissent ?? '-'}\n\n(미리보기: 실제 앱에서는 decision.md 전문이 보입니다)`
          : d.kind === 'autopilot'
            ? autopilotReport(apEvents, apRunning).markdown
            : '# 아침 보고 — 2026-12-20\n\n(미리보기: 실제 앱에서는 reports 폴더의 보고서 전문이 보입니다)';
      return { ...d, markdown };
    },
    usageSummary: async () => ({ ...summarizeUsage([...store.values()].map((ev) => meetingUsage(ev))), planCalls: apEvents.length ? autopilotReport(apEvents, apRunning).planCalls : 0 }),
    revealDoc: async () => {},
    listTickets: async () => tickets,
    actOnTicket: async (a) => (tickets = applyTicketAction(tickets, (company?.staff ?? []).map((x) => x.name), a, new Date().toISOString())),
    // 미리보기 구현 단계: 실제 AI·git 대신 단계만 재생한다 (작업 → 검토 → 병합 결재 대기)
    startWork: async (id) => {
      const t = tickets.find((x) => x.id === id);
      if (!t) throw new Error('업무를 찾을 수 없습니다');
      if (!t.assignee || !t.reviewer) throw new Error('담당과 리뷰어를 먼저 정하세요');
      const doer = company?.staff.find((s) => s.name === t.assignee);
      if (!doer || !IMPLEMENTER_KINDS.includes(doer.kind)) throw new Error(`지금은 Claude·Gemini·Codex 직원만 구현을 맡을 수 있습니다 (${t.assignee}: ${doer?.kind ?? '?'})`);
      const at = () => new Date().toISOString();
      const branch = `ai-work/${id.toLowerCase()}`;
      const set = (fn: (x: Ticket) => void) => {
        tickets = tickets.map((x) => (x.id === id ? (fn(x), { ...x }) : x));
        workListeners.forEach((cb) => cb());
      };
      set((x) => {
        x.status = 'doing';
        x.work = { state: 'running', branch, dir: `C:\\ai\\runs\\work\\${id}`, base: 'abc1234', implementer: t.assignee!, reviewerName: t.reviewer!, startedAt: at() };
        x.log.push({ at: at(), text: `AI 구현 시작 — 담당 ${t.assignee}, 작업 브랜치 ${branch}` });
      });
      workTimer = setTimeout(() => {
        set((x) => {
          x.status = 'review';
          x.work = { ...x.work!, state: 'reviewing', report: '## 한 일\n- (미리보기) 회의실 목록에 검색칸을 추가했습니다\n\n## 바꾼 파일\n- MeetingRoom.tsx\n\n## 확인 방법\n- 회의가 6개 이상일 때 검색칸이 보이는지\n\n## 남은 일·대표 결재 필요\n- 없음', files: [{ path: 'apps/desktop/src/renderer/src/MeetingRoom.tsx', added: 12, removed: 2 }], diff: '--- a/MeetingRoom.tsx\n+++ b/MeetingRoom.tsx\n@@ -98,2 +98,12 @@\n-        <div className="list-body">\n+        <label className="search-box">…</label>\n+        <div className="list-body">', commit: 'def5678' };
          x.log.push({ at: at(), text: `구현 끝 — 파일 1개, 리뷰 ${t.reviewer}에게` });
        });
        workTimer = setTimeout(() => {
          set((x) => {
            x.work = { ...x.work!, state: 'ready', review: { ok: true, summary: '(미리보기) 업무 범위 안의 작은 변경이고 문제를 찾지 못했습니다.', issues: [] }, endedAt: at() };
            x.log.push({ at: at(), text: '검토 통과 — 대표 병합 결재 대기' });
          });
        }, 1500);
      }, 1500);
      return tickets;
    },
    stopWork: async (id) => {
      clearTimeout(workTimer);
      tickets = tickets.map((x) => (x.id === id && x.work ? { ...x, status: 'todo', work: { ...x.work, state: 'failed', error: '대표가 중단했습니다' } } : x));
      workListeners.forEach((cb) => cb());
    },
    mergeWork: async (id) => {
      tickets = tickets.map((x) => (x.id === id && x.work?.state === 'ready' ? { ...x, status: 'done', doneAt: new Date().toISOString(), work: { ...x.work, state: 'merged', merged: '9abcdef' }, log: [...x.log, { at: new Date().toISOString(), text: '대표가 병합 — (미리보기) 브랜치' }] } : x));
      return tickets;
    },
    discardWork: async (id) => {
      tickets = tickets.map((x) => (x.id === id && x.work ? { ...x, status: 'todo', work: { ...x.work, state: 'discarded' }, log: [...x.log, { at: new Date().toISOString(), text: '대표가 AI 작업을 버림 — 업무는 다시 대기' }] } : x));
      return tickets;
    },
    onTicketsChanged: (cb) => {
      workListeners.add(cb);
      return () => workListeners.delete(cb);
    },
    stopMeeting: async () => {
      if (!liveId) return;
      clearTimeout(timer);
      mockPaused = false;
      resumeNext = undefined;
      const e = { ts: new Date().toISOString(), type: 'meeting.aborted', error: 'AbortError: 중단됨' };
      store.get(liveId)!.push(e);
      const id = liveId;
      liveId = undefined;
      listeners.forEach((l) => l(id, e));
    },
    pickFolder: async () => null,
    browserLoginStatus: async () => browserLogin,
    openBrowserLogin: async () => {
      await new Promise((r) => setTimeout(r, 3000));
      return (browserLogin = { saved: true, savedAt: new Date().toISOString(), sites: ['google.com', 'kmong.com', 'naver.com'] });
    },
    clearBrowserLogin: async () => (browserLogin = { saved: false, sites: [] }),
    getCompany: async () => company,
    detectAgents: async () => [
      { kind: 'claude', ok: true, version: '2.1.337 (Claude Code)', models: ['opus', 'sonnet', 'haiku'] },
      { kind: 'codex', ok: true, version: 'codex-cli 0.174.0', models: ['gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6-astra', 'gpt-6-sol', 'gpt-6-luna', 'gpt-5.6-luna'] },
      { kind: 'gemini', ok: true, version: '0.72.1', models: ['default'] },
      { kind: 'strata', ok: false, error: 'Strata가 실행 중이 아님', models: [], local: true },
      { kind: 'ollama', ok: false, error: 'Ollama가 실행 중이 아님', models: [], local: true },
      { kind: 'lmstudio', ok: false, error: 'LM Studio가 실행 중이 아님', models: [], local: true },
    ],
    proposeOrg: async (req) => {
      validateProjectFolder(req.project);
      await new Promise((r) => setTimeout(r, 1500));
      // 미리보기 전용: 맡길 일에 #실패를 넣으면 메인 AI 제안 실패를 재현한다
      if (req.work.includes('#실패')) throw new Error('(미리보기) 메인 AI가 응답하지 않았습니다');
      return {
        summary: `${req.work.slice(0, 30)}… 에 맞춰 구현 2명, 교차 검수 1명, PM 1명으로 꾸렸습니다. (미리보기 예시)`,
        fixes: [],
        staff: [
          { name: '의장', role: 'chair', kind: req.chair.kind, model: req.chair.model, inMeetings: false, reason: '대표가 고른 메인 AI' },
          { name: 'PM', role: 'pm', kind: 'claude', model: 'sonnet', inMeetings: false, reason: '업무를 쪼개 배정' },
          { name: 'Codex', role: 'developer', kind: 'codex', model: 'gpt-6-luna', inMeetings: true, reason: '구현 중심' },
          { name: 'Claude', role: 'developer', kind: 'claude', model: 'sonnet', inMeetings: true, reason: '설계·구현' },
          { name: 'Gemini', role: 'reviewer', kind: 'gemini', model: 'default', inMeetings: true, reason: '다른 AI로 교차 검수' },
        ],
      };
    },
    saveCompany: async (c) => {
      validateCompanyShape(c);
      company = c;
      sessionStorage.setItem('preview.company', JSON.stringify(c));
    },
    autopilotStatus: async () => ({ running: apRunning, events: apEvents }),
    startAutopilot: async (settings) => {
      if (apRunning) throw new Error('자율 모드가 이미 켜져 있습니다');
      if (company && isDriveRoot(company.project)) throw new Error(`회사 프로젝트 폴더가 드라이브 전체(${company.project})라 자율 모드를 켤 수 없습니다. 인사·설정 → 인사의 "첫 실행 가이드 다시 하기"에서 프로젝트 전용 폴더로 바꾸세요.`);
      apRunning = true;
      apPaused = false;
      apFinish = false;
      apEvents = [];
      apStartedAt = Date.now();
      apEmit('autopilot.started', {
        focus: company?.work ?? '',
        goal: settings.goal,
        ...(settings.browser ? { browser: settings.browser } : {}),
        limits: { maxCycles: settings.maxCycles, maxCalls: settings.maxCalls, perMeetingCalls: settings.perMeetingCalls, until: new Date(apStartedAt + settings.hours * 3600_000).toISOString() },
      });
      apEmit('autopilot.planning', { cycle: 1 });
      const plan = async () => {
        if (!apRunning) return;
        // 일시정지 중이면 안건을 내지 않고 기다린다
        if (apPaused) return void setTimeout(plan, 500);
        const revenue = settings.goal === 'revenue';
        const topic = revenue
          ? '소규모 가게용 예약 페이지 제작 대행을 첫 수익원으로 삼을 만한가? (미리보기 예시)'
          : '회의 중 형식 오류를 줄이려면 토론자 출력 형식을 어떻게 고칠까? (미리보기 예시)';
        const why = revenue ? 'AI 직원이 바로 만들 수 있고 초기 비용이 거의 없음. 수요는 추정이라 대표 확인이 필요함' : '최근 회의 2건에서 형식 오류와 확인 못 한 근거가 반복됨';
        apEmit('autopilot.plan', {
          cycle: 1,
          topic,
          category: revenue ? '아이디어' : '일하는 방식',
          why,
          constraints: [],
        });
        const { id } = await mock.startMeeting({ topic, constraints: [], debaters: [], chair: '', maxRounds: 2, minRounds: 1, maxCalls: settings.perMeetingCalls, project: '', readFiles: true, origin: 'autopilot', why });
        const wait = () => (liveId === id ? setTimeout(wait, 500) : finish());
        const finish = () => {
          if (!apRunning) return;
          apEmit('autopilot.meeting', { cycle: 1, meetingId: id, adopted: '절충', calls: 8, totalCalls: 9 });
          apEmit('autopilot.stopped', { reason: apFinish ? 'finished' : 'cycles', cycles: 1, calls: 9 });
          apRunning = false;
        };
        wait();
      };
      setTimeout(plan, 1500);
    },
    controlAutopilot: async (c) => {
      if (!apRunning) throw new Error('자율 모드가 꺼져 있습니다');
      switch (c.type) {
        case 'pause':
          if (apPaused) return;
          apPaused = true;
          apEmit('autopilot.paused', { cycle: 1 });
          if (liveId) await mock.controlMeeting(liveId, { type: 'pause' });
          return;
        case 'resume':
          if (!apPaused) return;
          apPaused = false;
          apEmit('autopilot.resumed');
          if (liveId) await mock.controlMeeting(liveId, { type: 'resume' });
          return;
        case 'finish':
          apFinish = true;
          apEmit('autopilot.finish_requested', { cycle: 1 });
          return;
        case 'adjust': {
          const l = c.limits;
          if (l.perMeetingCalls !== undefined && l.perMeetingCalls < 4) throw new Error('회의 한 번의 호출 예산은 4회 이상이어야 합니다');
          apEmit('autopilot.adjusted', {
            limits: { maxCycles: l.maxCycles, maxCalls: l.maxCalls, perMeetingCalls: l.perMeetingCalls, until: new Date(apStartedAt + (l.hours ?? 8) * 3600_000).toISOString() },
          });
          return;
        }
      }
    },
    stopAutopilot: async () => {
      if (!apRunning) return;
      apRunning = false;
      if (liveId) await mock.stopMeeting();
      apEmit('autopilot.stopped', { reason: 'aborted', cycles: 0, calls: 0 });
    },
    onAutopilotEvent: (cb) => {
      apListeners.add(cb);
      return () => apListeners.delete(cb);
    },
    onMeetingEvent: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
  return mock;
}

export const isPreview = typeof window !== 'undefined' && !window.api;
export const api: DesktopApi = (typeof window !== 'undefined' && window.api) || createMockApi();
