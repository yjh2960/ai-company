import { useEffect, useState } from 'react';
import { AGENT_LABEL, defaultStaff } from '../../shared/companyDefaults.ts';
import type { AgentStatus, Company, OrgProposal, Role, Staff } from '../../shared/types.ts';
import { api, isPreview } from './api.ts';
import { avatarOf, Icon, useT } from './ui.tsx';

const ROLE_LABEL: Record<Role, string> = { chair: 'CEO/의장', pm: 'PM', developer: '개발', reviewer: '리뷰/QA' };
const MODEL_LABEL = (kind: string, model: string) => (model === 'default' ? 'CLI 기본 모델' : kind === 'claude' ? `Claude ${model}` : model);
const EXAMPLES = ['웹 서비스 새로 만들기', '기존 코드 리뷰하고 개선하기', '기획서·문서 작성하기', '버그 찾아 고치기'];

type Step = 1 | 2 | 3 | 4;

export function Onboarding({ onDone }: { onDone: (c: Company) => void }) {
  const t = useT();
  const [step, setStep] = useState<Step>(1);
  const [agents, setAgents] = useState<AgentStatus[] | null>(null);
  const [chair, setChair] = useState<{ kind: string; model: string } | null>(null);
  const [work, setWork] = useState('');
  const [project, setProject] = useState('');
  const [proposal, setProposal] = useState<OrgProposal | null>(null);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [error, setError] = useState('');
  const [proposeFailed, setProposeFailed] = useState(false);
  const [usedDefault, setUsedDefault] = useState(false);

  useEffect(() => {
    void api.detectAgents().then((a) => {
      setAgents(a);
      const first = a.find((x) => x.ok && x.kind === 'claude') ?? a.find((x) => x.ok);
      if (first) setChair({ kind: first.kind, model: first.kind === 'claude' ? 'opus' : first.models[0]! });
    });
    void api.info().then((i) => setProject((p) => p || i.defaultProject));
  }, []);

  const propose = async () => {
    if (!chair) return;
    setError('');
    setStep(3);
    try {
      const p = await api.proposeOrg({ work, chair, project });
      setProposal(p);
      setStaff(p.staff);
      setStep(4);
    } catch (e) {
      setError(clean(e));
      setProposeFailed(true);
      setStep(2);
    }
  };

  /** 제안이 실패하면: 연결된 AI로 기본 조직을 만들어 확인 단계로 (대표가 고칠 수 있다) */
  const useDefault = () => {
    if (!chair) return;
    setProposal(null);
    setStaff(defaultStaff(chair, okAgents));
    setUsedDefault(true);
    setError('');
    setStep(4);
  };

  const save = async () => {
    setError('');
    const at = new Date().toISOString();
    const company: Company = {
      version: 1,
      work: work.trim(),
      project,
      staff,
      createdAt: at,
      summary: proposal?.summary,
      history: [
        usedDefault
          ? { at, by: 'owner', text: `대표가 기본 조직으로 시작 (메인 AI 제안 실패): ${staff.map((s) => s.name).join(', ')}` }
          : { at, by: 'main-ai', text: `메인 AI가 기본 조직 구성: ${staff.map((s) => s.name).join(', ')}${proposal?.summary ? ` — ${proposal.summary}` : ''}` },
      ],
    };
    try {
      await api.saveCompany(company);
      onDone(company);
    } catch (e) {
      setError(clean(e));
    }
  };

  const okAgents = agents?.filter((a) => a.ok) ?? [];
  const debaters = staff.filter((s) => s.role !== 'chair' && s.inMeetings).length;
  const update = (i: number, patch: Partial<Staff>) => setStaff((ss) => ss.map((s, n) => (n === i ? { ...s, ...patch } : s)));

  return (
    <div className="onboard">
      <header className="onboard-head">
        <div className="brand">
          <span className="brand-mark">
            <Icon name="logo" />
          </span>
          <span>
            <b>AI 회사</b>
            <small>{isPreview ? '첫 실행 가이드 · 미리보기' : '첫 실행 가이드'}</small>
          </span>
        </div>
        <div className="stage" aria-label="가이드 단계">
          {(['메인 AI 고르기', '맡길 일', '직원 배치', '확인'] as const).map((label, i) => {
            const n = (i + 1) as Step;
            const state = n < step ? 'done' : n === step ? 'now' : 'todo';
            return (
              <span key={label} style={{ display: 'contents' }}>
                {i > 0 && <span className={`stage-line${n <= step ? ' done' : ''}`} />}
                <span className={`stage-step ${state}`} aria-current={state === 'now' ? 'step' : undefined}>
                  <span className="pip">{state === 'done' && <Icon name="check" />}</span>
                  <span>{label}</span>
                </span>
              </span>
            );
          })}
        </div>
      </header>

      <main className="onboard-body">
        {step === 1 && (
          <section className="onboard-step">
            <h1>회사를 이끌 메인 AI를 고르세요</h1>
            <p className="lead">고른 AI가 {t('chair')}(CEO)가 됩니다. 회의를 주재하고, 맡길 일에 맞춰 직원을 배치합니다.</p>
            {!agents && (
              <p className="muted">
                이 PC에 연결된 AI를 확인하는 중<span className="typing" aria-hidden="true"><i /><i /><i /></span>
              </p>
            )}
            <div className="agent-cards">
              {agents?.map((a) => {
                const av = avatarOf(a.kind, false);
                return (
                  <div key={a.kind} className={`agent-card${a.ok ? '' : ' off'}${chair?.kind === a.kind ? ' picked' : ''}`}>
                    <div className="agent-card-head">
                      <span className={`avatar ${av.cls}`}>{av.initials}</span>
                      <div>
                        <b>{AGENT_LABEL[a.kind] ?? a.kind}</b>
                        <small className={a.ok ? 'c-ok' : a.local ? 'muted' : 'c-danger'}>{a.ok ? `연결됨 · ${a.version}` : a.local ? '설치·실행하면 연결됩니다 (구독 없이 무료, 파일 읽기는 못 함)' : `연결 안 됨 · ${a.error ?? ''}`}</small>
                      </div>
                    </div>
                    {a.ok && (
                      <div className="model-options" role="radiogroup" aria-label={`${AGENT_LABEL[a.kind]} 모델`}>
                        {a.models.map((m) => (
                          <label key={m} className="radio-card">
                            <input type="radio" name="chair" checked={chair?.kind === a.kind && chair.model === m} onChange={() => setChair({ kind: a.kind, model: m })} />
                            <span>
                              <b>{MODEL_LABEL(a.kind, m)}</b>
                              {a.kind === 'claude' && m === 'opus' && <small>판단이 가장 깊음 · 의장 기본값</small>}
                            </span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {agents && okAgents.length < 2 && <div className="banner danger">회의를 하려면 AI가 2개 이상 연결되어 있어야 합니다. Claude Code, Codex, Gemini CLI 로그인 상태나 Strata·Ollama·LM Studio 실행 여부를 확인하세요.</div>}
          </section>
        )}

        {step === 2 && (
          <section className="onboard-step">
            <h1>어떤 일을 맡기시겠어요?</h1>
            <p className="lead">
              {chair && `${AGENT_LABEL[chair.kind]} ${MODEL_LABEL(chair.kind, chair.model)}`}가 이 설명을 읽고 직원을 배치합니다. 구체적일수록 배치가 정확해집니다.
            </p>
            <label className="field">
              <span className="field-label">맡길 일</span>
              <textarea className="text" rows={5} value={work} onChange={(e) => setWork(e.target.value)} placeholder="예: 우리 회사 예약 웹사이트를 Next.js로 새로 만들고, 결제와 관리자 화면까지 붙이고 싶습니다." autoFocus />
            </label>
            <div className="filter-row">
              {EXAMPLES.map((x) => (
                <button key={x} type="button" className="chip" onClick={() => setWork((w) => (w ? `${w}\n${x}` : x))}>
                  <Icon name="plus" sm />
                  {x}
                </button>
              ))}
            </div>
            <div className="field">
              <span className="field-label">{t('form.project')}</span>
              <div className="inline">
                <input className="text" style={{ flex: 1, minWidth: 260 }} value={project} onChange={(e) => setProject(e.target.value)} aria-label={t('form.project')} />
                <button type="button" className="btn" onClick={() => void api.pickFolder().then((p) => p && setProject(p))}>
                  <Icon name="search" sm />
                  {t('pick.folder')}
                </button>
              </div>
            </div>
            {error && (
              <div className="banner danger stack">
                <p>{error}</p>
                {proposeFailed && chair && (
                  <p className="fallback">
                    메인 AI가 직원을 배치하지 못했습니다. 다시 맡기거나, 연결된 AI로 만든 기본 조직으로 시작한 뒤 확인 단계에서 고칠 수 있습니다.{' '}
                    <button type="button" className="btn sm" onClick={useDefault}>
                      기본 조직으로 시작
                    </button>
                  </p>
                )}
              </div>
            )}
          </section>
        )}

        {step === 3 && (
          <section className="onboard-step center">
            <span className={`avatar ${avatarOf(chair?.kind ?? '', true).cls}`}>의</span>
            <h1>메인 AI가 직원을 배치하고 있습니다</h1>
            <p className="lead">
              맡길 일을 읽고 직책과 모델을 고르는 중<span className="typing" aria-hidden="true"><i /><i /><i /></span>
            </p>
            <p className="muted">보통 30초~1분 걸립니다. 구독 사용량을 씁니다.</p>
          </section>
        )}

        {step === 4 && (
          <section className="onboard-step">
            <h1>{usedDefault ? '기본 조직입니다' : '이렇게 배치했습니다'}</h1>
            {usedDefault && <p className="lead">메인 AI 대신 연결된 AI로 만든 기본 조직입니다. 직책·모델·회의 참석을 고친 뒤 시작하세요. 나중에 인사·설정에서도 바꿀 수 있습니다.</p>}
            {proposal?.summary && <p className="lead">{proposal.summary}</p>}
            {proposal?.fixes.length ? (
              <div className="banner">
                <Icon name="alert" sm /> 엔진이 고친 점: {proposal.fixes.join(' · ')}
              </div>
            ) : null}
            <table className="staff">
              <thead>
                <tr>
                  <th>직원</th>
                  <th>{t('role')}</th>
                  <th>{t('model')}</th>
                  <th>회의 참석</th>
                  <th>이유</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {staff.map((s, i) => {
                  const av = avatarOf(s.kind, s.role === 'chair');
                  const models = agents?.find((a) => a.kind === s.kind)?.models ?? [s.model];
                  return (
                    <tr key={`${s.name}-${i}`}>
                      <td>
                        <span className="who">
                          <span className={`avatar sm ${av.cls}`}>{av.initials}</span>
                          <span>
                            <b>{s.name}</b>
                            <small>{AGENT_LABEL[s.kind]}</small>
                          </span>
                        </span>
                      </td>
                      <td>
                        {s.role === 'chair' ? (
                          ROLE_LABEL.chair
                        ) : (
                          <select className="text model" value={s.role} onChange={(e) => update(i, { role: e.target.value as Role })} aria-label={`${s.name} 직책`}>
                            {(['pm', 'developer', 'reviewer'] as Role[]).map((r) => (
                              <option key={r} value={r}>
                                {ROLE_LABEL[r]}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                      <td>
                        <select className="text model" value={s.model} onChange={(e) => update(i, { model: e.target.value })} aria-label={`${s.name} 모델`} disabled={s.role === 'chair'}>
                          {models.map((m) => (
                            <option key={m} value={m}>
                              {MODEL_LABEL(s.kind, m)}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        {s.role === 'chair' ? (
                          <span className="muted">주재</span>
                        ) : (
                          <label className="check">
                            <input type="checkbox" checked={s.inMeetings} onChange={(e) => update(i, { inMeetings: e.target.checked })} aria-label={`${s.name} 회의 참석`} />
                          </label>
                        )}
                      </td>
                      <td className="reason">{s.reason}</td>
                      <td>
                        {s.role !== 'chair' && (
                          <button className="icon-btn" title="빼기" aria-label={`${s.name} 빼기`} onClick={() => setStaff((ss) => ss.filter((_, n) => n !== i))}>
                            <Icon name="x" sm />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {debaters < 2 && <div className="banner danger">회의에 참석하는 직원이 2명 이상이어야 합니다.</div>}
            {error && <div className="banner danger">{error}</div>}
          </section>
        )}
      </main>

      <footer className="decide onboard-foot">
        {step === 1 && (
          <button className="btn primary" disabled={!chair || okAgents.length < 2} onClick={() => setStep(2)}>
            다음
          </button>
        )}
        {step === 2 && (
          <>
            <button className="btn primary" disabled={!work.trim() || !project.trim()} onClick={() => void propose()}>
              <Icon name="people" sm />
              메인 AI에게 배치 맡기기
            </button>
            <button className="btn ghost" onClick={() => setStep(1)}>
              이전
            </button>
          </>
        )}
        {step === 4 && (
          <>
            <button className="btn primary" disabled={debaters < 2} onClick={() => void save()}>
              <Icon name="check" sm />
              이대로 회사 시작
            </button>
            <button className="btn" onClick={() => void propose()}>
              <Icon name="refresh" sm />
              다시 제안받기
            </button>
            <button className="btn ghost" onClick={() => setStep(2)}>
              이전
            </button>
          </>
        )}
        <span className="spacer" />
        <span className="decide-note">나중에 인사·설정에서 가이드를 다시 실행할 수 있습니다</span>
      </footer>
    </div>
  );
}

function clean(e: unknown): string {
  return e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e);
}
