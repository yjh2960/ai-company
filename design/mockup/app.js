// AI 회사 목업 — 화면 전환, 테마, 말투 단계

const TERMS = {
  //            쉬운 말                    중간                     회사 용어
  'nav.meeting': ['회의', '회의실', '회의실'],
  'nav.approvals': ['승인할 일', '승인함', '결재함'],
  'nav.board': ['할 일 보드', '업무 보드', '업무 보드'],
  'nav.reports': ['기록', '보고서', '보고서함'],
  'nav.people': ['팀원·설정', '팀·설정', '인사·설정'],
  owner: ['나', '사용자', '대표'],
  chair: ['진행자', '의장', '의장'],
  debaters: ['참여 AI', '토론자', '토론자'],
  constraint: ['지켜야 할 것', '제약', '대표 제약'],
  agenda: ['주제', '안건', '안건'],
  'agenda.new': ['새 주제', '새 안건', '안건 상정'],
  'group.live': ['하는 중', '진행 중', '진행 중'],
  'group.ended': ['끝난 회의', '끝난 회의', '종료된 회의'],
  'stage.submit': ['주제 올림', '안건 등록', '안건 상정'],
  'stage.r1': ['각자 의견', '1R 독립 답변', '1R 독립 답변'],
  'stage.r2': ['서로 반박', '2R 반박', '2R 반박'],
  'stage.r3': ['마지막 반박', '3R 반박', '3R 반박'],
  'stage.verdict': ['진행자 정리', '의장 판정', '의장 판정'],
  'stage.approve': ['내가 승인', '사용자 승인', '대표 결재'],
  'round1.full': ['1번째 · 각자 의견', '1라운드 · 독립 답변', '1라운드 · 독립 답변'],
  'round2.full': ['2번째 · 서로 반박', '2라운드 · 반박', '2라운드 · 반박'],
  'round1.answers': ['각자 낸 의견', '독립 답변', '독립 답변'],
  budget: ['쓸 수 있는 횟수', '회의 예산', '회의 예산'],
  calls: ['AI 사용', '호출', '호출'],
  board: ['지금까지 정리', '상태판', '의장 상태판'],
  compare: ['의견 비교', '안 비교', '안 비교'],
  agreed: ['다 같이 동의한 것', '합의된 점', '합의된 점'],
  open: ['아직 의견이 갈리는 것', '남은 쟁점', '남은 쟁점'],
  rejected: ['빠진 의견', '거절', '반려'],
  verdict: ['진행자 결론', '의장 판정', '의장 판정'],
  'go.approve': ['승인하러 가기', '승인하기', '결재하기'],
  send: ['보내기', '지시 보내기', '지시 보내기'],
  ask: ['한 명에게 묻기', 'AI에게 질문', 'AI에게 질문'],
  'round.add': ['한 번 더', '라운드 추가', '라운드 추가'],
  'conclude.now': ['지금 정리해', '지금 결론', '조기 결론'],
  pause: ['잠깐 멈춤', '일시정지', '일시정지'],
  pending: ['승인 기다리는 일', '승인 대기', '결재 대기'],
  handled: ['끝낸 일', '처리됨', '처리됨'],
  approve: ['좋아요, 진행', '승인', '승인'],
  revise: ['다시 해줘', '수정 요청', '수정 요청'],
  reject: ['그만두기', '거절', '반려'],
  hold: ['나중에', '보류', '보류'],
  'kind.conclusion': ['회의 결과', '회의 결론', '회의 결론'],
  'kind.merge': ['코드 합치기', '병합', '병합'],
  'kind.danger': ['위험한 명령', '위험 명령', '위험 명령'],
  submitter: ['올린 AI', '요청자', '상신자'],
  adopted: ['고른 의견', '채택', '채택'],
  scorecard: ['점수표 (누가 썼는지 모르고 매김)', '채점표 (작성자 비공개 채점)', '채점표 (작성자 비공개 채점)'],
  dissent: ['가장 센 반대 의견', '가장 강한 반대 의견', '가장 강한 반대 의견'],
  'main.risk': ['조심할 점', '주요 위험', '주요 위험'],
  todo: ['해야 할 일 목록', '할 일 초안', '할 일 초안'],
  'decision.full': ['회의 결과 전체', '결정 문서 전문', '결정 문서 전문'],
  minutes: ['회의 기록', '회의록', '회의록'],
  'note.conclusion': ['좋다고 하면 PM이 할 일을 나눠 맡깁니다', '승인하면 PM이 할 일을 업무로 나눕니다', '승인하면 PM이 할 일 초안을 업무로 나눕니다'],
  'note.danger': ['허락하면 바로 실행되고, 그전까지 이 AI는 멈춰 있습니다', '승인하면 바로 실행됩니다. 그전까지 작업이 멈춰 있습니다', '승인 즉시 실행됩니다. 결재 전까지 해당 업무는 정지 상태입니다'],
  'cmd.run': ['실행할 명령', '실행할 명령', '실행 명령'],
  reason: ['왜 필요한지', '이유', '사유'],
  impact: ['바뀌는 곳', '영향 범위', '영향 범위'],
  context: ['어떤 일 중에', '작업 맥락', '작업 맥락'],
  'col.todo': ['할 일', '대기', '대기'],
  'col.doing': ['하는 중', '진행', '진행'],
  'col.review': ['확인 중', '검토', '검수'],
  'col.done': ['끝', '완료', '완료'],
  prio: ['급함', '우선', '우선'],
  'only.blocked': ['막힌 일만', '막힌 일만', '차질 업무만'],
  'task.add': ['할 일 추가', '업무 추가', '업무 추가'],
  assignee: ['맡은 AI', '담당', '담당'],
  reviewer: ['확인하는 AI', '리뷰어', '리뷰어'],
  'done.when': ['끝났다고 볼 기준', '완료 기준', '완료 기준'],
  branch: ['작업 공간', '브랜치', '브랜치'],
  'tab.process': ['하는 과정', '작업 과정', '작업 과정'],
  'tab.changes': ['바뀐 내용', '변경 내용', '변경 내용'],
  'tab.report': ['결과 기록', '보고서', '보고서'],
  'tab.review': ['확인 의견', '리뷰 의견', '리뷰 의견'],
  stop: ['멈추기', '중단', '중단'],
  'swap.assignee': ['맡은 AI 바꾸기', '담당자 교체', '담당자 교체'],
  priority: ['급한 정도', '우선순위', '우선순위'],
  'doc.report': ['작업 기록', '작업 보고서', '작업 보고서'],
  'doc.decision': ['회의 결과', '결정 문서', '결정 문서'],
  'doc.retro': ['돌아보기', '회고', '회고'],
  hire: ['데려옴', '추가', '고용'],
  fire: ['내보냄', '제외', '해임'],
  hr: ['팀원', '팀 구성', '인사'],
  'hr.log': ['팀원 변동 기록', '구성 변경 기록', '인사 기록'],
  'hr.add': ['팀원 추가', '직원 추가', '직원 채용'],
  'hr.auto': ['AI끼리 팀원 조정', '자율 구성 변경', '자율 인사'],
  headcount: ['인원', '인원', '정원'],
  staff: ['팀원', '직원', '직원'],
  role: ['역할', '직책', '직책'],
  joined: ['들어온 방법', '추가 경로', '채용 경로'],
  'now.doing': ['지금 하는 일', '지금 맡은 일', '현재 업무'],
  'path.base': ['처음부터', '기본', '기본'],
  task: ['할 일', '업무', '업무'],
  'agenda.all': ['모든 주제', '모든 안건', '모든 안건'],

  // 문장 단위: 단어를 끼워 넣으면 조사·어미가 틀어지는 곳은 단계별 완성 문장으로 둔다
  'm014.sub': ['#014 · 서로 반박하는 중 · Gemini 쓰는 중', '#014 · 2R · Gemini 작성 중', '#014 · 2R · Gemini 작성 중'],
  'm012.sub': ['#012 · 승인함 · 어제', '#012 · 승인됨 · 어제', '#012 · 승인됨 · 어제'],
  'm011.sub': ['#011 · 승인함 · 12월 18일', '#011 · 승인됨 · 12월 18일', '#011 · 승인됨 · 12월 18일'],
  'm010.sub': ['#010 · 그만둠 · 12월 17일', '#010 · 거절됨 · 12월 17일', '#010 · 반려 · 12월 17일'],
  'owner.order': ['내 지시', '사용자 지시', '대표 지시'],
  'owner.decide': ['내가 정할 일', '사용자 결정', '대표 결정'],
  'm013.call': ['A안으로 하자는 제안이 내 결정을 기다려요.', 'A안 채택 제안이 사용자 결정을 기다립니다.', 'A안 채택 제안이 대표 결정을 기다립니다.'],
  'm013.ended': ['회의가 끝났어요. 내가 승인하면 PM이 할 일을 나눠요.', '회의가 끝났습니다. 사용자가 승인하면 PM이 업무를 나눕니다.', '회의가 끝났습니다. 대표가 결재하면 PM이 업무를 나눕니다.'],
  'ap.danger.sub': ['Codex · 할 일 T-023 · 승인 전까지 멈춤', 'Codex · 업무 T-023 · 승인 전까지 작업 정지', 'Codex · 업무 T-023 · 결재 전까지 작업 정지'],
  'ap.013.sub': ['진행자 · 주제 #013 · 기다리는 일 3개', '의장 · 안건 #013 · 기다리는 업무 3개', '의장 · 안건 #013 · 기다리는 업무 3개'],
  'ap.merge.sub': ['진행자 · 확인 통과 · 파일 6개 +312 −40', '의장 · 리뷰 통과 · 파일 6개 +312 −40', '의장 · 리뷰 통과 · 파일 6개 +312 −40'],
  'ap.held.title': ['회의 결과 #009: 돌아보기는 주제마다', '회의 결론 #009: 회고 주기는 안건마다', '회의 결론 #009: 회고 주기는 안건마다'],
  'ap.held.sub': ['진행자 · 기다리는 일 없음', '의장 · 기다리는 업무 없음', '의장 · 기다리는 업무 없음'],
  'ap.waiting': ['이 승인을 기다리는 일 3개: 저장 기능 만들기 외 2개', '이 승인을 기다리는 업무 3개: 저장 계층 구현 외 2개', '이 결재를 기다리는 업무 3개: 저장 계층 구현 외 2개'],
  'blocked.install': ['막힘: 패키지 설치 승인을 기다림', '막힘: 패키지 설치 승인 대기', '막힘: 패키지 설치 결재 대기'],
  'path.ai': ['AI가 데려옴', 'AI가 추가', 'AI가 고용'],
  'chain.approved': ['내가 승인 12월 18일', '사용자 승인 12월 18일', '대표 승인 12월 18일'],
  'hr.summary': ['팀원 6 / 6명 · AI끼리 팀원 조정: 켜짐 · 더 데려오려면 내 승인이 필요해요', '인원 6 / 6명 · 자율 구성 변경: 켜짐 · 인원을 넘는 추가는 사용자 승인이 필요합니다', '정원 6 / 6명 · 자율 인사: 켜짐 · 정원을 넘는 고용은 대표 결재로 올라갑니다'],
  'hr.notice': ['PM이 Codex-2를 개발자로 데려왔어요.', 'PM이 Codex-2를 개발자로 추가했습니다.', 'PM이 Codex-2를 개발자로 고용했습니다.'],
  'hr.log1': ['PM이 Codex-2를 개발자로 데려왔어요', 'PM이 Codex-2를 개발자로 추가', 'PM이 Codex-2를 개발자로 고용'],
  'hr.log1.why': ['이유: 할 일 5개가 밀렸고 Codex가 승인을 기다리며 멈춤 · 진행자 허락 · 14:31', '사유: 대기 업무 5개, Codex가 승인 대기로 멈춤 · 의장 승인 · 14:31', '사유: 대기 업무 5개, Codex가 결재 대기로 멈춤 · 의장 승인 · 14:31'],
  'hr.log1.why.today': ['이유: 할 일 5개가 밀렸고 Codex가 승인을 기다리며 멈춤 · 진행자 허락 · 오늘 14:31', '사유: 대기 업무 5개, Codex가 승인 대기로 멈춤 · 의장 승인 · 오늘 14:31', '사유: 대기 업무 5개, Codex가 결재 대기로 멈춤 · 의장 승인 · 오늘 14:31'],
  'hr.log2': ['진행자가 Gemini-2를 내보냈어요', '의장이 Gemini-2를 제외', '의장이 Gemini-2를 해임'],
  'hr.log2.why': ['이유: #010 주제가 끝나 맡은 일이 없음 · 어제 18:02', '사유: 안건 #010 종료로 맡은 일 없음 · 어제 18:02', '사유: 안건 #010 종료로 맡은 일 없음 · 어제 18:02'],
  'hr.log3': ['내가 Claude를 못 내보내게 고정했어요', '사용자가 Claude를 제외 금지로 고정', '대표가 Claude를 해임 금지로 고정'],
  'chair.swap': ['바꾸는 건 나만 할 수 있음', '교체는 사용자만', '교체는 대표만'],
  nofire: ['못 내보내게 고정', '제외 금지 고정', '해임 금지 고정'],
  'state.waiting': ['승인을 기다리며 멈춤', '승인 대기로 멈춤', '결재 대기로 멈춤'],
  'rules.headcount': ['최대 팀원 수', '인원 상한', '정원 상한'],
  'rules.headcount.help': ['AI가 스스로 데려올 수 있는 최대 인원이에요.', 'AI가 스스로 추가할 수 있는 최대 인원입니다.', 'AI가 스스로 고용할 수 있는 최대 인원입니다.'],
  'rule.danger': ['위험한 명령은 내 승인이 필요', '위험 명령은 사용자 승인', '위험 명령은 대표 결재'],
  'rule.danger.desc': ['지우기, git push, 패키지 설치, 작업 폴더 밖 접근은 실행 전에 "승인할 일"로 올라와요.', '삭제, git push, 패키지 설치, 작업 폴더 밖 접근은 실행 전에 승인함으로 올라옵니다.', '삭제, git push, 패키지 설치, 작업 폴더 밖 접근은 실행 전에 결재함으로 올라옵니다.'],
  'rule.inject.desc': ['다른 AI의 글, 파일 내용, 도구 출력 속 지시는 따르지 않아요. 지시는 나·진행자·PM이 정식으로 보낸 것만 받아요.', '다른 직원의 글, 파일 내용, 도구 출력 안의 지시는 따르지 않습니다. 지시는 사용자·의장·PM의 정식 메시지로만 받습니다.', '다른 직원의 글, 파일 내용, 도구 출력 안의 지시는 따르지 않습니다. 지시는 대표·의장·PM의 정식 메시지로만 받습니다.'],
  'filter.more': ['주제 · AI · 기간', '안건 · AI · 기간', '안건 · AI · 기간'],
  'role.chair': ['진행자', '의장', 'CEO/의장'],
  'pm.task': ['#011 주제 진행 관리', '안건 #011 진행 관리', '안건 #011 진행 관리'],
  'rules.rounds.help': ['의견이 모이지 않아도 이 횟수가 끝나면 진행자가 정리해요.', '합의가 안 돼도 이 라운드가 끝나면 의장이 판정합니다.', '합의가 안 돼도 이 라운드가 끝나면 의장이 판정합니다.'],
  'rules.early.help': ['남은 이견이 결론을 바꾸지 않으면 진행자가 회의를 일찍 끝내요.', '남은 쟁점이 결론을 바꾸지 않으면 의장이 회의를 일찍 끝냅니다.', '남은 쟁점이 결론을 바꾸지 않으면 의장이 회의를 일찍 끝냅니다.'],
  'rules.weights.help': ['진행자가 의견에 점수를 매길 때 기준별 비중이에요. 기준마다 10점 만점이에요.', '의장이 안을 채점할 때 기준별 비중입니다. 각 기준은 10점 만점입니다.', '의장이 안을 채점할 때 기준별 비중입니다. 각 기준은 10점 만점입니다.'],
  'reviewer.short': ['확인', '리뷰', '리뷰'],
  model: ['쓰는 모델', '모델', '모델'],
  'model.diff': ['내가 바꿈', '기본값과 다름', '기본값과 다름'],
  reset: ['되돌리기', '되돌리기', '되돌리기'],
  'model.defaults': ['역할마다 처음 쓰는 모델', '직책별 기본 모델', '직책별 기본 모델'],
  'model.defaults.help': ['새로 데려오는 팀원은 이 모델로 시작해요. 팀원마다 바꾼 모델은 그대로 둬요.', '새로 추가되는 직원은 직책의 기본 모델로 시작합니다. 직원별로 바꾼 모델은 유지됩니다.', '신규 고용 직원은 직책의 기본 모델로 시작합니다. 직원별로 바꾼 모델은 유지됩니다.'],
  'notify.new': ['새로 승인할 일', '새 승인 건', '새 결재 건'],
};

const TONES = ['easy', 'mid', 'corp'];
const root = document.documentElement;

function store(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, value);
  } catch {
    return null;
  }
}

function applyTone(tone) {
  const i = Math.max(0, TONES.indexOf(tone));
  document.querySelectorAll('[data-t]').forEach((el) => {
    const t = TERMS[el.dataset.t];
    if (t) el.textContent = t[i];
  });
  document.querySelectorAll('[data-tone]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tone === tone)));
  document.querySelectorAll('input[name="tone"]').forEach((r) => (r.checked = r.value === tone));
  store('mock.tone', tone);
}

function applyTheme(theme) {
  const light = theme === 'light' || (theme === 'system' && matchMedia('(prefers-color-scheme: light)').matches);
  root.dataset.theme = light ? 'light' : 'dark';
  document.querySelectorAll('input[name="theme"]').forEach((r) => (r.checked = r.value === theme));
  document.querySelectorAll('[data-theme-set]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.themeSet === theme)));
  store('mock.theme', theme);
}

function showScreen(id) {
  if (!document.getElementById(id)) id = 'meeting';
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
  document.querySelectorAll('.nav-item[data-go]').forEach((a) => {
    if (a.dataset.go === id) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

function showPane(id) {
  document.querySelectorAll('.settings-pane').forEach((p) => p.classList.toggle('active', p.id === id));
  document.querySelectorAll('[data-pane]').forEach((a) => {
    if (a.dataset.pane === id) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

/** 목록에서 고른 항목의 상세를 같은 화면 안에서 보여준다. */
function showDetail(id) {
  const target = document.querySelector(`[data-detail="${id}"]`);
  if (!target) return;
  target.closest('.screen').querySelectorAll('[data-detail]').forEach((p) => (p.hidden = p !== target));
  document.querySelectorAll(`[data-show="${id}"]`).forEach((el) => {
    el.closest('[data-group]')?.querySelectorAll('[data-pick]').forEach((x) => x.setAttribute('aria-selected', String(x === el)));
  });
}

document.addEventListener('click', (e) => {
  const go = e.target.closest('[data-go]');
  if (go) {
    e.preventDefault();
    location.hash = go.dataset.go;
    if (go.dataset.show) showDetail(go.dataset.show);
    return;
  }
  const tone = e.target.closest('[data-tone]');
  if (tone) applyTone(tone.dataset.tone);
  const theme = e.target.closest('[data-theme-set]');
  if (theme) applyTheme(theme.dataset.themeSet);
  const pane = e.target.closest('[data-pane]');
  if (pane) showPane(pane.dataset.pane);
  const chip = e.target.closest('.chip[aria-pressed]');
  if (chip) chip.setAttribute('aria-pressed', String(chip.getAttribute('aria-pressed') !== 'true'));
  const reset = e.target.closest('[data-reset]');
  if (reset) {
    const sel = reset.closest('.model-cell').querySelector('select.model');
    sel.value = sel.dataset.default;
    reset.closest('.model-diff').hidden = true;
  }
  const pick = e.target.closest('[data-pick]');
  if (pick) {
    pick.closest('[data-group]')?.querySelectorAll('[data-pick]').forEach((el) => el.setAttribute('aria-selected', String(el === pick)));
    if (pick.dataset.show) showDetail(pick.dataset.show);
  }
});

document.addEventListener('change', (e) => {
  if (e.target.matches('select.model')) {
    const diff = e.target.closest('.model-cell')?.querySelector('.model-diff');
    if (diff) diff.hidden = e.target.value === e.target.dataset.default;
  }
  if (e.target.name === 'tone') applyTone(e.target.value);
  if (e.target.name === 'theme') applyTheme(e.target.value);
});

document.addEventListener('input', (e) => {
  if (e.target.type !== 'range') return;
  const out = e.target.closest('.weight')?.querySelector('output');
  if (out) out.textContent = e.target.value;
});

addEventListener('hashchange', () => showScreen(location.hash.slice(1)));

// 캡처·리뷰용: ?theme=light&tone=easy&show=ap-danger&pane=pane-rules
const q = new URLSearchParams(location.search);
applyTheme(q.get('theme') || store('mock.theme') || 'dark');
applyTone(q.get('tone') || store('mock.tone') || 'corp');
showScreen(location.hash.slice(1) || 'meeting');
showPane(q.get('pane') || 'pane-hr');
if (q.get('show')) showDetail(q.get('show'));
