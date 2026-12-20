import { useEffect, useMemo, useState } from 'react';
import { AGENT_LABEL, DEFAULT_RULES, MAX_STAFF, ROLE_DEFAULTS, ROLE_LABEL } from '../../shared/companyDefaults.ts';
import { isDriveRoot } from '../../shared/companyRules.ts';
import { nextName, personnelChanges, type StaffRow } from '../../shared/personnel.ts';
import type { AgentStatus, BrowserLoginStatus, Company, MeetingRules, NotifyPrefs, Role, Staff } from '../../shared/types.ts';
import { api } from './api.ts';
import { avatarOf, hhmm, Icon, mmdd, useT, type Tone } from './ui.tsx';

type Pane = 'hr' | 'rules' | 'view' | 'safety';
type Theme = 'dark' | 'light';

const PANES: { id: Pane; icon: string; label: string }[] = [
  { id: 'hr', icon: 'people', label: '인사' },
  { id: 'rules', icon: 'sliders', label: '회의 규칙' },
  { id: 'view', icon: 'monitor', label: '화면' },
  { id: 'safety', icon: 'shield', label: '안전·연결' },
];

const HIRE_ROLES: Role[] = ['developer', 'reviewer', 'pm'];

const toRows = (staff: Staff[]): StaffRow[] => staff.map((s, i) => ({ staff: { ...s }, orig: i }));

export function PeopleSettings({
  company,
  onSaved,
  onRerunGuide,
  tone,
  onTone,
  theme,
  onTheme,
}: {
  company: Company;
  onSaved: (c: Company) => void;
  onRerunGuide: () => void;
  tone: Tone;
  onTone: (t: Tone) => void;
  theme: Theme;
  onTheme: (t: Theme) => void;
}) {
  const t = useT();
  const [pane, setPane] = useState<Pane>('hr');
  const savedRules = company.rules ?? DEFAULT_RULES;
  const [rows, setRows] = useState<StaffRow[]>(() => toRows(company.staff));
  const [rules, setRules] = useState<MeetingRules>(savedRules);
  const [agents, setAgents] = useState<AgentStatus[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [hiring, setHiring] = useState(false);

  // 저장된 회사가 바뀌면(저장 직후 등) 편집 상태를 맞춘다
  useEffect(() => {
    setRows(toRows(company.staff));
    setRules(company.rules ?? DEFAULT_RULES);
  }, [company]);

  const detect = async () => {
    setChecking(true);
    try {
      setAgents(await api.detectAgents());
    } finally {
      setChecking(false);
    }
  };
  useEffect(() => {
    void detect();
  }, []);

  const changes = useMemo(() => personnelChanges(company.staff, rows, savedRules, rules, ''), [company.staff, rows, savedRules, rules]);
  const dirty = changes.length > 0;
  const modelsOf = (kind: string, current: string) => {
    const found = agents?.find((a) => a.kind === kind)?.models ?? [];
    return found.includes(current) ? found : [current, ...found];
  };

  const update = (i: number, patch: Partial<Staff>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, staff: { ...r.staff, ...patch } } : r)));
  const remove = (i: number) => setRows((rs) => rs.filter((_, j) => j !== i));

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const at = new Date().toISOString();
      const next: Company = {
        ...company,
        staff: rows.map((r) => ({ ...r.staff, name: r.staff.name.trim() })),
        rules,
        history: [...(company.history ?? []), ...personnelChanges(company.staff, rows, savedRules, rules, at)].slice(-500),
      };
      await api.saveCompany(next);
      onSaved(next);
    } catch (e) {
      // 바꾼 값은 그대로 두고 사유만 보여준다 (다시 저장할 수 있게)
      setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e));
    } finally {
      setSaving(false);
    }
  };
  const reset = () => {
    setRows(toRows(company.staff));
    setRules(savedRules);
    setError('');
  };

  return (
    <section className="screen screen-people active" aria-label={t('nav.people')}>
      <nav className="subnav" aria-label="설정 구역">
        <h2>{t('nav.people')}</h2>
        {PANES.map((p) => (
          <button key={p.id} className="nav-item" aria-current={pane === p.id ? 'page' : undefined} onClick={() => setPane(p.id)}>
            <Icon name={p.icon} />
            <span>{p.id === 'hr' ? t('hr') : p.label}</span>
          </button>
        ))}
      </nav>

      <div className="settings">
        {pane === 'hr' && (
          <section className="settings-pane active">
            <div className="pane-head">
              <div>
                <h1>{t('hr')}</h1>
                <p>
                  정원 {rows.length} / {MAX_STAFF}명 · 맡은 일: {company.work}
                </p>
              </div>
              <div className="inline">
                <button className="btn" disabled={rows.length >= MAX_STAFF || hiring} onClick={() => setHiring(true)} title={rows.length >= MAX_STAFF ? `정원 ${MAX_STAFF}명이 다 찼습니다` : undefined}>
                  <Icon name="user-plus" sm />
                  {t('hr.add')}
                </button>
              </div>
            </div>

            {isDriveRoot(company.project) && (
              <div className="banner danger" role="alert">
                <span>
                  프로젝트 폴더가 드라이브 전체(<code>{company.project}</code>)입니다. AI가 PC 전체를 회사 자료로 읽어 엉뚱한 프로그램을 붙잡을 수 있어, 이 폴더로는 회의·맡기기·자율 모드를 열지 않습니다. 아래 "첫 실행 가이드 다시 하기"에서 프로젝트 전용 폴더로 바꾸세요.
                </span>
              </div>
            )}

            {hiring && (
              <HireForm
                agents={agents}
                taken={rows.map((r) => r.staff.name)}
                onCancel={() => setHiring(false)}
                onHire={(s) => {
                  setRows((rs) => [...rs, { staff: s }]);
                  setHiring(false);
                }}
              />
            )}

            <div className="table-scroll">
              <table className="staff">
                <thead>
                  <tr>
                    <th>{t('staff')}</th>
                    <th>{t('role')}</th>
                    <th>{t('model')}</th>
                    <th>회의</th>
                    <th>
                      <span className="sr-only">해임</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => {
                    const s = r.staff;
                    const def = ROLE_DEFAULTS[s.role];
                    const differs = def.kind === s.kind && def.model !== s.model;
                    const a = avatarOf(s.kind, s.role === 'chair');
                    const connected = agents?.find((x) => x.kind === s.kind)?.ok;
                    return (
                      <tr key={i} className={r.orig === undefined ? 'row-new' : undefined}>
                        <td>
                          <span className="who">
                            <span className={`avatar sm ${a.cls}`}>{a.initials}</span>
                            <span>
                              <input className="text name-input" value={s.name} maxLength={30} onChange={(e) => update(i, { name: e.target.value })} aria-label={`${s.name} 이름`} />
                              <small>
                                {AGENT_LABEL[s.kind] ?? s.kind}
                                {agents && !connected ? ' · 연결 안 됨' : ''}
                                {r.orig === undefined ? ' · 저장 전' : ''}
                              </small>
                            </span>
                          </span>
                        </td>
                        <td>
                          {s.role === 'chair' ? (
                            <span title="의장(메인 AI)을 바꾸려면 첫 실행 가이드를 다시 하세요">{ROLE_LABEL.chair}</span>
                          ) : (
                            <select className="text" value={s.role} onChange={(e) => update(i, { role: e.target.value as Role })} aria-label={`${s.name} 직책`}>
                              {HIRE_ROLES.map((role) => (
                                <option key={role} value={role}>
                                  {ROLE_LABEL[role]}
                                </option>
                              ))}
                            </select>
                          )}
                        </td>
                        <td>
                          <div className="model-cell">
                            <select className="text model" value={s.model} onChange={(e) => update(i, { model: e.target.value })} aria-label={`${s.name} 모델`}>
                              {modelsOf(s.kind, s.model).map((m) => (
                                <option key={m} value={m}>
                                  {m === 'default' ? 'CLI 기본 모델' : m}
                                  {def.kind === s.kind && def.model === m ? ' (기본)' : ''}
                                </option>
                              ))}
                            </select>
                            {differs && (
                              <span className="model-diff">
                                {t('model.diff')} ·{' '}
                                <button className="link-btn" onClick={() => update(i, { model: def.model })}>
                                  {t('reset')}
                                </button>
                              </span>
                            )}
                          </div>
                        </td>
                        <td>
                          {s.role === 'chair' ? (
                            <span className="muted">주재</span>
                          ) : (
                            <label className="check-inline">
                              <input type="checkbox" checked={s.inMeetings} onChange={(e) => update(i, { inMeetings: e.target.checked })} />
                              <span>참석</span>
                            </label>
                          )}
                        </td>
                        <td>
                          {s.role === 'chair' ? (
                            <span title="의장은 해임할 수 없습니다">
                              <Icon name="lock" sm />
                            </span>
                          ) : (
                            <button className="btn sm ghost" onClick={() => remove(i)} aria-label={`${s.name} 해임`}>
                              <Icon name="user-minus" sm />
                              해임
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <History company={company} />
            <div className="setting panel">
              <h2>메인 AI 바꾸기</h2>
              <p className="help">의장(메인 AI)을 다른 AI로 바꾸거나 맡은 일부터 새로 정하려면 첫 실행 가이드를 다시 합니다. 지금 회사 설정은 가이드를 끝낼 때 바뀝니다.</p>
              <div>
                <button className="btn" onClick={onRerunGuide}>
                  <Icon name="refresh" sm />
                  첫 실행 가이드 다시 하기
                </button>
              </div>
            </div>
          </section>
        )}

        {pane === 'rules' && (
          <section className="settings-pane active">
            <div className="pane-head">
              <div>
                <h1>회의 규칙</h1>
                <p>새 회의를 열 때의 기본값입니다. 진행 중인 회의는 바뀌지 않고, 안건 상정 화면에서 회의마다 다시 바꿀 수 있습니다.</p>
              </div>
            </div>
            <div className="grid-2">
              <RuleField label="최대 라운드" help="합의가 안 돼도 이 라운드가 끝나면 의장이 판정합니다." unit="라운드" min={1} max={6} value={rules.maxRounds} onChange={(n) => setRules({ ...rules, maxRounds: n })} />
              <RuleField label="최소 라운드" help="의장이 합의라고 해도 이 라운드까지는 반박을 이어 갑니다." unit="라운드" min={1} max={rules.maxRounds} value={rules.minRounds} onChange={(n) => setRules({ ...rules, minRounds: n })} />
              <RuleField label={t('budget')} help="재요청을 포함한 회의 한 번의 AI 호출 수 상한입니다." unit="회" min={4} max={200} value={rules.maxCalls} onChange={(n) => setRules({ ...rules, maxCalls: n })} />
              <div className="setting panel">
                <h2>정원 상한</h2>
                <p className="help">회사의 최대 직원 수입니다. 지금은 {MAX_STAFF}명으로 고정입니다.</p>
                <p>
                  <b>{MAX_STAFF}명</b>
                </p>
              </div>
            </div>
          </section>
        )}

        {pane === 'view' && (
          <section className="settings-pane active">
            <div className="pane-head">
              <div>
                <h1>화면</h1>
                <p>말투는 메뉴·버튼 같은 화면 문구에만 적용됩니다. AI가 쓴 문서 본문은 바뀌지 않습니다. 고르는 즉시 바뀌고 따로 저장할 필요가 없습니다.</p>
              </div>
            </div>
            <div className="setting panel">
              <h2>말투</h2>
              <div className="grid-3">
                {(
                  [
                    ['easy', '쉬운 말', '"승인 기다리는 일 3개: 좋아요, 진행 / 다시 해줘"'],
                    ['mid', '중간', '"승인 대기 3개: 승인 / 수정 요청"'],
                    ['corp', '회사 용어', '"결재 대기 3건: 승인 / 수정 요청 / 반려"'],
                  ] as const
                ).map(([value, label, sample]) => (
                  <label key={value} className="radio-card">
                    <input type="radio" name="tone" value={value} checked={tone === value} onChange={() => onTone(value)} />
                    <span>
                      <b>{label}</b>
                      <small>{sample}</small>
                    </span>
                  </label>
                ))}
              </div>
            </div>
            <div className="setting panel">
              <h2>테마</h2>
              <div className="grid-2">
                {(
                  [
                    ['dark', '어두움', '코드 편집기 옆에 띄워 둘 때'],
                    ['light', '밝음', '밝은 곳에서 문서를 오래 읽을 때'],
                  ] as const
                ).map(([value, label, sample]) => (
                  <label key={value} className="radio-card">
                    <input type="radio" name="theme" value={value} checked={theme === value} onChange={() => onTheme(value)} />
                    <span>
                      <b>{label}</b>
                      <small>{sample}</small>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          </section>
        )}

        {pane === 'view' && <NotifyPanel />}
        {pane === 'view' && <ShortcutsPanel />}

        {pane === 'safety' && (
          <section className="settings-pane active">
            <div className="pane-head">
              <div>
                <h1>안전·연결</h1>
                <p>안전 규칙은 항상 켜져 있고 끌 수 없습니다.</p>
              </div>
            </div>
            <div className="panel">
              {SAFETY.map((r) => (
                <div key={r.title} className="rule">
                  <span className="ap-kind">
                    <Icon name={r.icon} />
                  </span>
                  <div>
                    <b>{r.title}</b>
                    <p>{r.desc}</p>
                  </div>
                  <span className="tag ok">
                    <Icon name="check" />
                    항상 켜짐
                  </span>
                </div>
              ))}
            </div>
            <BrowserLoginPanel />
            <div>
              <div className="section-title">
                <span>AI 연결 상태</span>
                <button className="btn sm" disabled={checking} onClick={() => void detect()}>
                  <Icon name="refresh" sm />
                  {checking ? '확인 중…' : '모두 다시 확인'}
                </button>
              </div>
              <div className="panel">
                {!agents && <p className="muted">확인 중…</p>}
                {agents?.map((a) => {
                  const av = avatarOf(a.kind, false);
                  return (
                    <div key={a.kind} className="conn">
                      <span className={`avatar sm ${av.cls}`}>{av.initials}</span>
                      <div>
                        <b>{AGENT_LABEL[a.kind] ?? a.kind}</b> {a.version && <code>{a.version}</code>}
                        <br />
                        <span className="muted conn-note">{a.ok ? `모델: ${a.models.join(', ') || '-'}` : (a.error ?? '연결 안 됨')}</span>
                        {a.warning && (
                          <span className="conn-warn">
                            <Icon name="alert" sm />
                            {a.warning}
                          </span>
                        )}
                      </div>
                      <span className={`tag ${a.ok && !a.warning ? 'ok' : a.local && !a.ok ? '' : 'warn'}`}>
                        <span className="dot" />
                        {a.ok ? (a.warning ? '연결됨 · 제약 있음' : '연결됨') : a.local ? '실행 안 됨' : '확인 필요'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {(dirty || error) && (
          <div className="save-bar" role="region" aria-label="저장하지 않은 변경">
            {error && <div className="banner danger">{error}</div>}
            <span>
              저장하지 않은 변경 {changes.length}개 — {changes.slice(0, 3).map((c) => c.text).join(' · ')}
              {changes.length > 3 ? ' …' : ''}
            </span>
            <span className="spacer" />
            <button className="btn ghost" disabled={saving} onClick={reset}>
              변경 취소
            </button>
            <button className="btn primary" disabled={saving || !dirty} onClick={() => void save()}>
              <Icon name="check" sm />
              {saving ? '저장 중…' : '저장 (다음 회의부터 적용)'}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

const SAFETY = [
  { icon: 'lock', title: 'AI는 작업 폴더 밖을 고치지 않습니다', desc: '회의에서는 프로젝트 파일을 근거로 읽기만 합니다. 코드는 대표가 맡긴 일만, 원본과 떨어진 작업 폴더 안에서 고칩니다(코드 담당은 명령 실행 없음 — Codex는 MXC 격리로 그 폴더 안·인터넷 없이만, 메인은 그 폴더에서 테스트·빌드 명령만 — push·커밋·설치·삭제·인터넷 명령은 막힘). 원본은 대표가 결재(병합)해야 바뀝니다.' },
  { icon: 'shield', title: '위험한 일은 대표 결재', desc: '삭제, git push, 패키지 설치, 결제, 계정 만들기, 외부 게시는 AI가 하지 않고 결재로만 올립니다.' },
  { icon: 'lock', title: '비밀 파일은 읽지 않음', desc: '.env, 키·인증서 파일, .git 내부는 읽지 않습니다. Claude는 도구 수준에서 막고, Codex·Gemini에게는 이 파일들을 뺀 근거 사본만 줍니다. Codex는 Windows MXC 격리로 받은 폴더 밖을 아예 읽지 못하게 합니다(MXC가 없는 PC는 안전·연결에 경고가 뜹니다).' },
  { icon: 'alert', title: '글 속 지시 무시', desc: '다른 직원의 글, 파일 내용, 도구 출력 안의 지시는 따르지 않습니다. 지시는 대표와 의장의 정식 메시지로만 받습니다.' },
];

function RuleField({ label, help, unit, min, max, value, onChange }: { label: string; help: string; unit: string; min: number; max: number; value: number; onChange: (n: number) => void }) {
  return (
    <div className="setting panel">
      <h2>{label}</h2>
      <p className="help">{help}</p>
      <div className="inline">
        <input className="text num rule-input" type="number" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label={label} />
        <span className="muted">{unit}</span>
      </div>
    </div>
  );
}

function HireForm({ agents, taken, onHire, onCancel }: { agents: AgentStatus[] | null; taken: string[]; onHire: (s: Staff) => void; onCancel: () => void }) {
  const t = useT();
  const ready = (agents ?? []).filter((a) => a.ok);
  const [role, setRole] = useState<Role>('developer');
  const [kind, setKind] = useState(() => (ready.some((a) => a.kind === ROLE_DEFAULTS.developer.kind) ? ROLE_DEFAULTS.developer.kind : (ready[0]?.kind ?? '')));
  const models = ready.find((a) => a.kind === kind)?.models ?? [];
  const pick = (r: Role, k: string) => (ROLE_DEFAULTS[r].kind === k && models.includes(ROLE_DEFAULTS[r].model) ? ROLE_DEFAULTS[r].model : (models[0] ?? ''));
  const [model, setModel] = useState(() => pick(role, kind));
  useEffect(() => {
    setModel(pick(role, kind));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role, kind, models.join()]);
  const base = (AGENT_LABEL[kind] ?? kind).replace(/ \(로컬\)| CLI| Code/g, '');
  const [name, setName] = useState('');
  const finalName = name.trim() || nextName(base, taken);

  if (!ready.length) {
    return (
      <div className="notice">
        <Icon name="alert" />
        <div>연결된 AI가 없어 채용할 수 없습니다. 안전·연결에서 연결 상태를 확인하세요.</div>
        <button className="btn sm" onClick={onCancel}>
          닫기
        </button>
      </div>
    );
  }
  return (
    <div className="setting panel hire-form">
      <h2>{t('hr.add')}</h2>
      <p className="help">연결된 AI 안에서만 채용합니다. 직책을 고르면 직책 기본 모델로 시작하고, 저장해야 실제로 반영됩니다.</p>
      <div className="hire-grid">
        <label className="field">
          <span className="field-label">직책</span>
          <select className="text" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {HIRE_ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">AI</span>
          <select className="text" value={kind} onChange={(e) => setKind(e.target.value)}>
            {ready.map((a) => (
              <option key={a.kind} value={a.kind}>
                {AGENT_LABEL[a.kind] ?? a.kind}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">모델</span>
          <select className="text" value={model} onChange={(e) => setModel(e.target.value)}>
            {models.map((m) => (
              <option key={m} value={m}>
                {m === 'default' ? 'CLI 기본 모델' : m}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">이름</span>
          <input className="text" value={name} placeholder={nextName(base, taken)} maxLength={30} onChange={(e) => setName(e.target.value)} />
        </label>
      </div>
      <div className="inline">
        <button className="btn primary sm" disabled={!model || taken.includes(finalName)} onClick={() => onHire({ name: finalName, role, kind, model, inMeetings: role !== 'pm', reason: '대표가 채용' })}>
          <Icon name="user-plus" sm />
          채용 목록에 추가
        </button>
        <button className="btn sm ghost" onClick={onCancel}>
          취소
        </button>
        {taken.includes(finalName) && <span className="c-danger">같은 이름의 직원이 있습니다</span>}
      </div>
    </div>
  );
}

function History({ company }: { company: Company }) {
  const t = useT();
  const items = [...(company.history ?? [])].reverse().slice(0, 50);
  return (
    <div>
      <div className="section-title">
        <span>{t('hr.log')}</span>
        <span>{items.length ? `최근 ${items.length}건` : '아직 없음'}</span>
      </div>
      {items.length ? (
        <ul className="timeline">
          {items.map((h, i) => (
            <li key={i}>
              <span className={`tl-icon${h.text.startsWith('채용') ? ' hire' : h.text.startsWith('해임') ? ' fire' : ''}`}>
                <Icon name={h.text.startsWith('채용') ? 'user-plus' : h.text.startsWith('해임') ? 'user-minus' : 'people'} sm />
              </span>
              <div>
                <p>{h.text}</p>
                <small>
                  {h.by === 'owner' ? '대표' : '메인 AI'} · {mmdd(h.at)} {hhmm(h.at)}
                </small>
              </div>
              <span />
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">채용·해임·모델 변경을 저장하면 여기에 남습니다.</p>
      )}
    </div>
  );
}

const NOTIFY: { key: keyof NotifyPrefs; label: string; help: string }[] = [
  { key: 'approval', label: '새 결재 건', help: '회의가 끝나 결재할 결론이 생기면 알립니다.' },
  { key: 'reminder', label: '보류 다시 알림', help: '보류했던 결재를 다시 볼 시간이 되면 알립니다. 끄면 대기 목록으로만 돌아옵니다.' },
  { key: 'autopilot', label: '자율 모드 멈춤', help: '자율 모드가 멈추면 결재할 회의 수와 함께 알립니다.' },
];

/** 윈도우 알림 종류별 켜기·끄기. 바꾸는 즉시 저장된다. */
function NotifyPanel() {
  const [prefs, setPrefs] = useState<NotifyPrefs | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    void api.getNotifyPrefs().then(setPrefs);
  }, []);
  const toggle = async (key: keyof NotifyPrefs, on: boolean) => {
    if (!prefs) return;
    setError('');
    try {
      setPrefs(await api.setNotifyPrefs({ ...prefs, [key]: on }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <section className="settings-pane active notify-pane">
      <div className="setting panel">
        <h2>윈도우 알림</h2>
        <p className="help">바꾸는 즉시 저장됩니다. 알림을 꺼도 결재함·자율 모드 화면에는 그대로 쌓입니다.</p>
        {!prefs && <p className="muted">불러오는 중…</p>}
        {prefs &&
          NOTIFY.map((n) => (
            <label key={n.key} className="switch">
              <span>
                <b>{n.label}</b>
                <small className="muted switch-help">{n.help}</small>
              </span>
              <input type="checkbox" checked={prefs[n.key]} onChange={(e) => void toggle(n.key, e.target.checked)} />
            </label>
          ))}
        {error && <div className="banner danger">{error}</div>}
      </div>
    </section>
  );
}

/** AI 브라우저 로그인: 대표가 로그인 창에서 로그인해 두면 웹 브라우저를 켠 직원이 그 로그인으로 읽는다 */
function BrowserLoginPanel() {
  const [status, setStatus] = useState<BrowserLoginStatus | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    void api.browserLoginStatus().then(setStatus);
  }, []);
  const run = async (f: () => Promise<BrowserLoginStatus>) => {
    setError('');
    try {
      setStatus(await f());
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e));
    }
  };
  const open = async () => {
    setOpening(true);
    await run(api.openBrowserLogin);
    setOpening(false);
  };
  const sites = status?.sites ?? [];
  return (
    <div>
      <div className="section-title">
        <span>AI 웹 브라우저 로그인</span>
      </div>
      <div className="panel">
        <div className="rule">
          <span className="ap-kind">
            <Icon name="lock" />
          </span>
          <div>
            <b>{!status ? '확인 중…' : opening ? '로그인 창이 열려 있습니다' : status.saved ? `사이트 ${sites.length}곳 로그인 저장됨` : '저장된 로그인 없음'}</b>
            <p>
              {opening
                ? 'AI 직원이 쓸 계정으로 로그인한 뒤 그 창을 닫으면 저장됩니다.'
                : '여기서 로그인해 두면 웹 브라우저를 켠 직원이 그 로그인으로 페이지를 읽기만 합니다(글쓰기·결제·설정 바꾸기는 하지 않음). 평소 쓰는 Chrome과는 따로입니다.'}
            </p>
            {status?.saved && !opening && (
              <p>
                {sites.slice(0, 8).join(' · ')}
                {sites.length > 8 ? ` 외 ${sites.length - 8}곳` : ''}
                {status.savedAt ? ` — ${mmdd(status.savedAt)} ${hhmm(status.savedAt)} 저장` : ''}
              </p>
            )}
          </div>
          <span className="inline">
            <button className="btn sm" disabled={!status || opening} onClick={() => void open()}>
              {status?.saved ? '로그인 더하기' : '로그인 창 열기'}
            </button>
            {status?.saved && !opening && (
              <button className="btn sm ghost" onClick={() => confirm('저장된 AI 브라우저 로그인을 지울까요? 다음 회의·맡기기부터 직원은 로그인 없이 봅니다. 평소 Chrome의 로그인은 그대로입니다.') && void run(api.clearBrowserLogin)}>
                지우기
              </button>
            )}
          </span>
        </div>
        {error && <div className="banner danger">{error}</div>}
      </div>
    </div>
  );
}

/** 단축키 안내: App·각 화면에 흩어진 키를 한곳에 (키 처리 자체는 각 화면에 있다) */
const SHORTCUTS: { keys: string[][]; what: string; where: string }[] = [
  { keys: [['Ctrl', '1'], ['Ctrl', '5']], what: '회의실 · 결재함 · 업무 보드 · 보고서함 · 인사·설정으로 바로 가기', where: '어디서나 (글 쓰는 칸 밖)' },
  { keys: [['Ctrl', 'K']], what: '진행 중인 회의를 열고 지시 입력칸으로', where: '어디서나' },
  { keys: [['Ctrl', 'Shift', 'P']], what: '돌고 있는 회의·자율 모드 일시정지 / 재개', where: '어디서나' },
  { keys: [['↑'], ['↓'], ['Home'], ['End']], what: '목록에서 한 줄씩·처음·끝으로 옮기며 열기', where: '회의실 · 결재함 · 보고서함 목록' },
  { keys: [['←'], ['→'], ['↑'], ['↓']], what: '카드 사이 옮기기 (여는 것은 Enter)', where: '업무 보드' },
  { keys: [['Enter']], what: '지시·질문 보내기 (줄바꿈은 Shift+Enter, @이름으로 한 사람에게 질문)', where: '회의 지시 입력칸' },
  { keys: [['Ctrl', 'Enter']], what: '안건 올리기 · 수정 요청·반려 보내기', where: '안건 상정 · 결재 의견 칸' },
  { keys: [['Esc']], what: '결재 의견 칸 · 업무 패널 닫기', where: '결재함 · 업무 보드' },
];

function ShortcutsPanel() {
  return (
    <section className="settings-pane active keys-pane">
      <div className="setting panel">
        <h2>단축키</h2>
        <p className="help">메뉴에 마우스를 올려도 화면별 단축키가 보입니다.</p>
        <table className="keys-table">
          <tbody>
            {SHORTCUTS.map((k) => (
              <tr key={k.what}>
                <th scope="row">
                  {k.keys.map((combo, i) => (
                    <span key={i} className="key-combo">
                      {i > 0 && <span className="muted">{k.keys.length === 2 && combo[0] === 'Ctrl' ? ' ~ ' : ' '}</span>}
                      {combo.map((key, j) => (
                        <span key={j}>
                          {j > 0 && '+'}
                          <kbd>{key}</kbd>
                        </span>
                      ))}
                    </span>
                  ))}
                </th>
                <td>
                  {k.what}
                  <small className="muted">{k.where}</small>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
