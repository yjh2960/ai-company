import { useEffect, useState, type FormEvent } from 'react';
import { DEFAULT_RULES, estimateCalls, estimateTaskCalls } from '../../shared/companyDefaults.ts';
import type { BrowserMode, Company, StartOptions, TaskStartOptions } from '../../shared/types.ts';
import { api } from './api.ts';
import { Icon, useT } from './ui.tsx';

const ROLE = { chair: 'CEO/의장', pm: 'PM', developer: '개발', reviewer: '리뷰/QA' } as const;
const MODEL = (kind: string, model: string) => (model === 'default' ? 'CLI 기본 모델' : model);

/** 회의에 부를 수 있는 직원: 회사 설정에서 의장을 뺀 전원 (회의 참석으로 정한 직원이 기본 선택) */
function candidates(company: Company) {
  return company.staff
    .filter((s) => s.role !== 'chair')
    .map((s) => ({ spec: `${s.kind}:${s.model}`, name: s.name, role: s.role, label: `${s.name} (${MODEL(s.kind, s.model)}) · ${ROLE[s.role]}`, cls: `c-${s.kind}`, on: s.inMeetings }));
}

export function NewMeeting({ company, onCancel, onStarted }: { company: Company; onCancel: () => void; onStarted: (id: string) => void }) {
  const t = useT();
  const DEBATERS = candidates(company);
  const chairStaff = company.staff.find((s) => s.role === 'chair')!;
  // 메인에게 맡기기(메인이 나눠 지시 → 검토 → 다시 고쳐 → 보고)가 기본, 토론이 필요할 때만 회의 (대표 결정 2026-12-20)
  const [mode, setMode] = useState<'meeting' | 'task'>('task');
  const [maxRevisions, setMaxRevisions] = useState(1);
  const [topic, setTopic] = useState('');
  const [constraints, setConstraints] = useState('');
  // 같은 AI·모델 직원이 여럿일 수 있어 선택은 목록 순번으로 관리한다
  const [picked, setPicked] = useState(() => DEBATERS.map((d) => d.on));
  const debaters = DEBATERS.filter((_, i) => picked[i]).map((d) => d.spec);
  const [chair, setChair] = useState(`${chairStaff.kind}:${chairStaff.model}`);
  // 기본값은 인사·설정 > 회의 규칙
  const rules = company.rules ?? DEFAULT_RULES;
  const [maxRounds, setMaxRounds] = useState(rules.maxRounds);
  const [minRounds, setMinRounds] = useState(rules.minRounds);
  const [maxCalls, setMaxCalls] = useState(rules.maxCalls);
  const [project, setProject] = useState(company.project);
  const [readFiles, setReadFiles] = useState(true);
  // 웹 브라우저는 대표가 켤 때만 (기본 끔, 대표 결정 2026-12-20)
  const [browser, setBrowser] = useState<BrowserMode | 'off'>('off');
  const [loginSites, setLoginSites] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api.info().then((i) => setProject((p) => p || i.defaultProject));
    void api.browserLoginStatus().then((s) => setLoginSites(s.saved ? s.sites.length : 0));
  }, []);

  const toggle = (i: number) => setPicked((ps) => ps.map((p, n) => (n === i ? !p : p)));
  // 이번 회의 의장: 회사 의장이 기본, 다른 직원의 AI로 바꿀 수 있다 (연결된 AI만 회사에 있으므로 쓸 수 있는 것만 나온다)
  const chairOptions = [...new Map([chairStaff, ...company.staff.filter((s) => s.role !== 'chair')].map((s) => [`${s.kind}:${s.model}`, s])).values()];
  const isTask = mode === 'task';
  const workers = DEBATERS.filter((_, i) => picked[i]);
  const need = isTask ? estimateTaskCalls(workers.length, maxRevisions) : estimateCalls(debaters.length, maxRounds);
  const short = (isTask ? workers.length >= 1 : debaters.length >= 2) && maxCalls < need;
  const enough = isTask ? workers.length >= 1 : debaters.length >= 2;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    const web = browser === 'off' ? {} : { browser };
    const opts: StartOptions | TaskStartOptions = isTask
      ? { mode: 'task', topic, constraints: constraints.split('\n'), chair, workers: workers.map((w) => ({ name: w.name, role: w.role, spec: w.spec })), maxRevisions, maxCalls: Math.max(maxCalls, workers.length + 3), project, readFiles, ...web }
      : {
          topic,
          constraints: constraints.split('\n'),
          debaters,
          chair,
          maxRounds,
          minRounds: Math.min(minRounds, maxRounds),
          maxCalls,
          project,
          readFiles,
          ...web,
        };
    try {
      const { id } = await api.startMeeting(opts);
      onStarted(id);
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="new-meeting"
      onSubmit={submit}
      onKeyDown={(e) => {
        // 입력칸에서도 Ctrl+Enter로 바로 개회
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.currentTarget.requestSubmit();
        }
      }}
    >
      <header className="head">
        <div>
          <h1>{isTask ? '메인에게 일 맡기기' : t('agenda.new')}</h1>
          <div className="meta">
            <span>
              {isTask
                ? `메인(${t('chair')})이 직원들에게 나눠 지시하고, 결과를 검토해 틀린 것은 "이렇게 다시 고쳐"라고 돌려보낸 뒤 ${t('owner')}에게 보고합니다.`
                : `${t('chair')}가 1라운드 독립 답변 → 반박 → 익명 판정 순서로 회의를 진행하고, 결과는 ${t('owner')} 결정을 기다립니다.`}
            </span>
          </div>
        </div>
      </header>
      <div className="form-body">
        <div className="seg mode-seg" role="group" aria-label="진행 방식">
          <button type="button" aria-pressed={isTask} onClick={() => setMode('task')}>
            메인에게 맡기기 (지시·검토)
          </button>
          <button type="button" aria-pressed={!isTask} onClick={() => setMode('meeting')}>
            회의 (토론·판정)
          </button>
        </div>
        <label className="field">
          <span className="field-label">{isTask ? '맡길 일' : t('form.topic')}</span>
          <textarea
            className="text"
            rows={3}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            required
            placeholder={isTask ? '예: 결재함 화면의 문구를 모두 조사해서, 쉬운 말로 바꿀 곳과 바꿀 문장을 표로 정리해 줘' : '예: 회의 기록 저장 방식을 JSONL로 유지할까, SQLite로 옮길까?'}
          />
        </label>
        <label className="field">
          <span className="field-label">{t('form.constraints')}</span>
          <textarea className="text" rows={3} value={constraints} onChange={(e) => setConstraints(e.target.value)} placeholder={'외부 서버 없이 사용자 PC에서만 동작\n개발자 1명 + AI 구독만 사용'} />
        </label>
        <fieldset className="field">
          <legend className="field-label">{isTask ? '일할 직원' : t('form.people')}</legend>
          <div className="inline">
            {DEBATERS.map((d, i) => (
              <label key={`${d.spec}-${i}`} className="check">
                <input type="checkbox" checked={picked[i]} onChange={() => toggle(i)} />
                <span className={`dot ${d.cls}`} aria-hidden="true" />
                {d.label}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid-4">
          <label className="field">
            <span className="field-label">{isTask ? '메인' : t('chair')}</span>
            <select className="text" value={chair} onChange={(e) => setChair(e.target.value)}>
              {chairOptions.map((s, i) => (
                <option key={`${s.kind}:${s.model}`} value={`${s.kind}:${s.model}`}>
                  {s.kind} {MODEL(s.kind, s.model)}
                  {i === 0 ? ' (회사 의장)' : ''}
                </option>
              ))}
            </select>
          </label>
          {isTask ? (
            <label className="field">
              <span className="field-label">다시 고치게 하는 횟수</span>
              <input className="text num" type="number" min={0} max={3} value={maxRevisions} onChange={(e) => setMaxRevisions(Number(e.target.value))} />
            </label>
          ) : (
            <>
              <label className="field">
                <span className="field-label">{t('form.rounds')}</span>
                <input className="text num" type="number" min={1} max={6} value={maxRounds} onChange={(e) => setMaxRounds(Number(e.target.value))} />
              </label>
              <label className="field">
                <span className="field-label">{t('form.minRounds')}</span>
                <input className="text num" type="number" min={1} max={maxRounds} value={minRounds} onChange={(e) => setMinRounds(Number(e.target.value))} />
              </label>
            </>
          )}
          <label className="field">
            <span className="field-label">{t('budget')} ({t('calls')})</span>
            <input className="text num" type="number" min={isTask ? workers.length + 3 : debaters.length + 2} value={maxCalls} onChange={(e) => setMaxCalls(Number(e.target.value))} />
          </label>
        </div>
        <div className="field">
          <span className="field-label">{t('form.project')}</span>
          <div className="inline">
            <input className="text" style={{ flex: 1, minWidth: 260 }} value={project} onChange={(e) => setProject(e.target.value)} aria-label={t('form.project')} />
            <button
              type="button"
              className="btn"
              onClick={() =>
                void api.pickFolder().then((p) => {
                  if (p) setProject(p);
                })
              }
            >
              <Icon name="search" sm />
              {t('pick.folder')}
            </button>
          </div>
          <label className="check">
            <input type="checkbox" checked={readFiles} onChange={(e) => setReadFiles(e.target.checked)} />
            {t('form.readFiles')}
          </label>
        </div>
        <div className="field">
          <span className="field-label" id="browser-label">
            웹 브라우저
          </span>
          <div className="seg" role="group" aria-labelledby="browser-label">
            {(
              [
                ['off', '끔'],
                ['visible', '보이는 창'],
                ['headless', '숨김'],
              ] as const
            ).map(([v, label]) => (
              <button key={v} type="button" aria-pressed={browser === v} onClick={() => setBrowser(v)}>
                {label}
              </button>
            ))}
          </div>
          {browser !== 'off' && (
            <p className="help">
              {isTask ? '직원' : '토론자'}이 이 PC의 Chrome으로 웹 페이지를 열어 봅니다 ({isTask ? '메인·코드 담당' : t('chair')}과 로컬 AI는 쓰지 않음).{' '}
              {browser === 'visible' ? '창을 닫으면 그 직원의 브라우저가 멈춥니다. ' : ''}
              {loginSites ? `저장된 로그인(사이트 ${loginSites}곳)으로 읽기만 합니다. ` : '저장된 로그인이 없어 로그인 없이 봅니다(인사·설정 > 안전·연결에서 저장). '}
              결제·글쓰기·다운로드는 하지 않게 했고, 내 PC에서 코드 실행·내 파일 올리기 도구는 막았습니다.
            </p>
          )}
        </div>
        {!enough && <div className="banner">{isTask ? '일할 직원을 1명 이상 고르세요.' : '토론자를 2명 이상 고르세요. 서로 다른 AI를 고르면 교차 검토가 됩니다.'}</div>}
        {short && (
          <div className="banner">
            {isTask
              ? `이 설정이면 호출이 최대 약 ${need}회 필요합니다 (지시 1 + (직원 ${workers.length} + 검토 1) × ${maxRevisions + 1}번 + 보고 1). 예산 ${maxCalls}회로는 다시 고치게 하는 횟수를 다 못 쓸 수 있습니다.`
              : `이 설정이면 호출이 약 ${need}회 필요합니다 (라운드 ${maxRounds} × (토론자 ${debaters.length} + 상태판 1) + 판정 1). 예산 ${maxCalls}회로는 라운드를 다 못 하고 일찍 판정될 수 있습니다.`}
          </div>
        )}
        {error && <div className="banner danger">{error}</div>}
      </div>
      <footer className="decide">
        <button type="submit" className="btn primary" disabled={busy || !topic.trim() || !enough}>
          <Icon name="send" sm />
          {isTask ? '메인에게 맡기기' : t('start.meeting')}
        </button>
        <button type="button" className="btn ghost" onClick={onCancel}>
          {t('cancel')}
        </button>
        <span className="spacer" />
        <span className="decide-note">
          AI {(isTask ? workers.length : debaters.length) + 1}명 · 최대 {maxCalls}회 호출 (필요 약 {need}회) · 구독 사용량을 씁니다 · Ctrl+Enter로 {isTask ? '맡기기' : '개회'}
        </span>
      </footer>
    </form>
  );
}
