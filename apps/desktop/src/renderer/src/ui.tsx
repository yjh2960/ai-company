import { createContext, useContext, useState, type KeyboardEvent, type ReactNode } from 'react';
import { TERMS } from './terms.ts';
import { gridMove, nextRowIndex } from '../../shared/listNav.ts';

/** 업무 보드(.col 안의 [data-ticket] 카드)에서 화살표로 카드 사이 초점을 옮긴다. 여는 것은 Enter. */
export function onBoardKeys(e: KeyboardEvent<HTMLElement>) {
  const cols = [...e.currentTarget.querySelectorAll<HTMLElement>('.col')].map((c) => [...c.querySelectorAll<HTMLButtonElement>('[data-ticket]')]);
  const active = document.activeElement as HTMLButtonElement;
  const col = cols.findIndex((c) => c.includes(active));
  if (col < 0) return;
  const to = gridMove(e.key, col, cols[col]!.indexOf(active), cols.map((c) => c.length));
  if (!to) return;
  e.preventDefault();
  cols[to.col]![to.row]!.focus();
}

/** 목록(.row 단추들)에서 ↑/↓·Home/End로 다음 줄을 골라 연다. 목록 상자의 onKeyDown에 단다. */
export function onListKeys(e: KeyboardEvent<HTMLElement>) {
  const rows = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button.row')];
  const i = rows.indexOf(document.activeElement as HTMLButtonElement);
  const j = nextRowIndex(e.key, i, rows.length);
  if (j === null) return;
  e.preventDefault();
  if (j === i) return;
  rows[j]!.focus();
  rows[j]!.click();
}

export type Tone = 'easy' | 'mid' | 'corp';
const TONES: Tone[] = ['easy', 'mid', 'corp'];

/** 앱에서 새로 쓰는 문구 (목업 사전에 없는 것) */
const APP_TERMS: Record<string, [string, string, string]> = {
  'ap.none': ['승인할 일이 없어요', '승인할 것이 없습니다', '결재할 것이 없습니다'],
  'ap.none.handled': ['아직 끝낸 일이 없어요', '아직 처리한 건이 없습니다', '아직 처리한 결재가 없습니다'],
  'ap.decision': ['내 결정', '결정', '결재'],
  'ap.undo': ['방금 결정 되돌리기', '승인 취소', '결재 취소'],
  'ap.undo.note': ['10분 안에는 되돌릴 수 있어요', '처리 후 10분 안에는 취소할 수 있습니다', '결재 후 10분 안에는 취소할 수 있습니다'],
  'ap.handled.note': ['이미 결정한 일이에요', '처리된 건입니다', '처리된 결재입니다'],
  'ap.approve.note': ['좋다고 하면 결정이 기록되고 할 일이 업무 보드에 올라가요. AI에게 만들게 하는 건 보드에서 따로 맡겨요.', '승인하면 결정이 기록되고 할 일이 업무 보드에 올라갑니다. AI 구현은 보드에서 업무별로 맡깁니다.', '승인하면 결정이 기록되고 할 일이 업무 보드에 올라갑니다. AI 구현은 업무 보드에서 업무별로 맡깁니다.'],
  'ap.autopilot.intro': [
    '진행자가 지난 회의를 보고 다음 주제를 스스로 찾고, 팀원들이 회의로 서로의 생각을 따지고 고쳐요. 결론은 모두 내 승인을 기다리고, AI가 코드를 직접 고치거나 합치지 않아요.',
    '의장이 지난 회의를 살펴 다음 안건을 스스로 찾고, 직원들이 회의로 서로의 안을 따지고 고칩니다. 결론은 모두 사용자 승인을 기다리며, 코드를 직접 고치거나 병합하지 않습니다.',
    '의장이 지난 회의를 살펴 다음 안건을 스스로 찾고, 직원들이 회의로 서로의 안을 따지고 고칩니다. 결론은 모두 대표 결재를 기다리며, 코드를 직접 고치거나 병합하지 않습니다.',
  ],
  'doc.autopilot': ['알아서 일한 기록', '자율 모드 기록', '자율 모드 기록'],
  'doc.none': ['아직 기록이 없어요. 회의가 끝나면 회의 결과가 여기에 쌓여요.', '아직 기록이 없습니다. 회의가 끝나면 결정 문서가 여기에 쌓입니다.', '아직 기록이 없습니다. 회의가 끝나면 결정 문서가 여기에 쌓입니다.'],
  writing: ['쓰는 중', '작성 중', '작성 중'],
  'chair.summarizing': ['진행자가 지금까지를 정리하는 중', '의장이 상태판 정리 중', '의장이 상태판 정리 중'],
  'chair.judging': ['진행자가 결론을 정리하는 중', '의장이 판정하는 중', '의장이 판정하는 중'],
  'next.round': ['다음 번째를 준비하는 중', '다음 라운드 준비 중', '다음 라운드 준비 중'],
  saving: ['회의 결과를 저장하는 중', '결정 문서 저장 중', '결정 문서 저장 중'],
  starting: ['회의를 여는 중', '회의 시작 중', '회의 개회 중'],
  stop: ['회의 멈추기', '회의 중단', '회의 중단'],
  'stop.confirm': ['정말 멈출까요? 지금 일하는 AI도 함께 멈춰요.', '회의를 중단할까요? 실행 중인 AI도 함께 종료됩니다.', '회의를 중단합니까? 실행 중인 AI도 함께 종료됩니다.'],
  'round.n': ['번째', '라운드', '라운드'],
  'round.first': ['각자 의견', '독립 답변', '독립 답변'],
  'round.rebuttal': ['서로 반박', '반박', '반박'],
  'board.done': ['정리했어요', '상태판 갱신', '상태판 갱신'],
  'next.question': ['다음에 물어볼 것', '다음 질문', '다음 라운드 질문'],
  consensus: ['다 같이 동의함', '합의됨', '합의됨'],
  'consensus.early': ['의견이 모여 일찍 끝냄', '합의로 조기 종료', '합의로 조기 종료'],
  'changed': ['생각을 바꿈', '입장 변경', '입장 변경'],
  'fails.when': ['이럴 때는 실패해요', '실패 조건', '실패 조건'],
  'answer.chair': ['진행자 질문에 대한 답', '의장 질문에 대한 답', '의장 질문에 대한 답'],
  weakness: ['약한 점', '약점', '약점'],
  agree: ['동의', '동의', '동의'],
  conclusion: ['결론', '결론', '결론'],
  'verified': ['직접 확인한 근거', '확인한 근거', '확인함'],
  'unverified': ['확인 못 한 근거', '확인 못 한 근거', '확인 안 함'],
  'decision.file': ['회의 결과 파일', '결정 문서', '결정 문서'],
  'failed.meeting': ['회의가 멈췄어요', '회의 실패', '회의 실패'],
  'aborted.meeting': ['내가 회의를 멈췄어요', '사용자가 회의를 중단함', '대표가 회의를 중단함'],
  'failed.say': ['이번에 말하지 못함', '발언 실패', '발언 실패'],
  'denied': ['비밀 파일 읽기를 막았어요', '비밀 파일 읽기 차단', '비밀 파일 읽기 차단'],
  'meetings.empty': ['아직 회의가 없어요. 새 주제를 올려 보세요.', '아직 회의가 없습니다. 새 안건을 올려 보세요.', '아직 회의가 없습니다. 안건을 상정해 보세요.'],
  'group.failed': ['멈춘 회의', '중단·실패', '중단·실패'],
  'start.meeting': ['회의 시작', '회의 시작', '회의 개회'],
  cancel: ['취소', '취소', '취소'],
  'form.topic': ['무엇을 정할까요?', '안건', '안건'],
  'form.constraints': ['꼭 지킬 것 (한 줄에 하나)', '제약 (한 줄에 하나)', '대표 제약 (한 줄에 하나)'],
  'form.people': ['참여할 AI', '토론자', '토론자'],
  'form.rounds': ['최대 횟수', '최대 라운드', '최대 라운드'],
  'form.minRounds': ['최소 횟수', '최소 라운드', '최소 라운드'],
  'form.project': ['AI가 읽을 프로젝트 폴더', '프로젝트 폴더', '프로젝트 폴더'],
  'form.readFiles': ['AI가 폴더의 파일을 읽어도 돼요 (읽기만)', '토론자·의장의 파일 읽기 허용 (읽기 전용)', '토론자·의장의 파일 열람 허용 (읽기 전용)'],
  'pick.folder': ['폴더 고르기', '폴더 선택', '폴더 선택'],
  'mock.banner': ['미리보기: 실제 AI 대신 기록된 회의를 다시 보여줘요', '미리보기 모드: 실제 AI 대신 기록된 회의를 재생합니다', '미리보기 모드: 실제 AI 대신 기록된 회의를 재생합니다'],
};

export function term(key: string, tone: Tone): string {
  const row = APP_TERMS[key] ?? TERMS[key];
  return row ? row[TONES.indexOf(tone)] : key;
}

const ToneContext = createContext<Tone>('corp');
export const ToneProvider = ({ tone, children }: { tone: Tone; children: ReactNode }) => (
  <ToneContext.Provider value={tone}>{children}</ToneContext.Provider>
);

/** 말투 단계에 맞는 문구 */
export function useT(): (key: string) => string {
  const tone = useContext(ToneContext);
  return (key) => term(key, tone);
}

export const Icon = ({ name, sm }: { name: string; sm?: boolean }) => (
  <svg className={sm ? 'icon sm' : 'icon'} aria-hidden="true">
    <use href={`#i-${name}`} />
  </svg>
);

export function hhmm(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function mmdd(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${d.getMonth() + 1}/${d.getDate()}`;
}

/** 직원 아바타: 의장/Claude/Codex/Gemini 식별색과 겹치지 않는 머리글자 */
export function avatarOf(kind: string, isChair: boolean): { cls: string; initials: string } {
  if (isChair) return { cls: 'av-chair', initials: '의' };
  if (kind === 'claude') return { cls: 'av-claude', initials: 'Cl' };
  if (kind === 'codex') return { cls: 'av-codex', initials: 'Cx' };
  if (kind === 'gemini') return { cls: 'av-gemini', initials: 'G' };
  if (kind === 'strata') return { cls: 'av-local', initials: 'St' };
  if (kind === 'ollama') return { cls: 'av-local', initials: 'Ol' };
  if (kind === 'lmstudio') return { cls: 'av-local', initials: 'LM' };
  return { cls: '', initials: kind.slice(0, 2) };
}

/** 대화의 "요약 먼저, 전문은 펼치기": 접혀 있으면 summary, 펼치면 full로 바꿔 보여 준다. 더 볼 것이 없으면(more=false) 버튼도 없다 */
export function Fold({ summary, full, more = true }: { summary: ReactNode; full: ReactNode; more?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {open && more ? full : summary}
      {more && (
        <button className="link-btn clamp-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? '요약만 보기' : '전문 보기'}
        </button>
      )}
    </>
  );
}
