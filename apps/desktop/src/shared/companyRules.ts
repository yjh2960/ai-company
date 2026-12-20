// 회사 설정의 모양 검증 (메인 프로세스와 화면 미리보기가 같이 쓴다. 노드·엔진 실행 코드를 쓰지 않는다)
import { MAX_STAFF } from './companyDefaults.ts';
import type { Company } from './types.ts';

export function validateCompanyShape(c: Company): void {
  if (c.version !== 1) throw new Error('알 수 없는 회사 설정 버전');
  if (!c.work?.trim()) throw new Error('맡길 일을 입력하세요');
  if (!c.project?.trim()) throw new Error('프로젝트 폴더를 정하세요');
  const chairs = c.staff.filter((s) => s.role === 'chair');
  if (chairs.length !== 1) throw new Error('의장은 1명이어야 합니다');
  if (c.staff.length > MAX_STAFF) throw new Error(`직원은 최대 ${MAX_STAFF}명입니다`);
  if (c.staff.filter((s) => s.inMeetings && s.role !== 'chair').length < 2) throw new Error('회의에 참석할 직원이 2명 이상이어야 합니다');
  const names = c.staff.map((s) => s.name.trim());
  if (names.some((n) => !n || n.length > 30)) throw new Error('직원 이름은 1~30자로 정하세요');
  if (new Set(names).size !== names.length) throw new Error('직원 이름이 겹칩니다');
  if (c.rules) {
    const r = c.rules;
    if (!(Number.isInteger(r.maxRounds) && r.maxRounds >= 1 && r.maxRounds <= 6)) throw new Error('최대 라운드는 1~6입니다');
    if (!(Number.isInteger(r.minRounds) && r.minRounds >= 1 && r.minRounds <= r.maxRounds)) throw new Error('최소 라운드는 1 이상, 최대 라운드 이하입니다');
    const debaters = c.staff.filter((s) => s.inMeetings && s.role !== 'chair').length;
    if (!(Number.isInteger(r.maxCalls) && r.maxCalls >= debaters + 2)) throw new Error(`회의 예산은 참석 직원 수 + 2(${debaters + 2}회) 이상이어야 합니다`);
  }
  if (c.history && (!Array.isArray(c.history) || c.history.length > 500)) throw new Error('인사 기록이 너무 깁니다');
}

/** 드라이브 전체(C:\, D:, \\서버\공유, /)인지: 프로젝트 폴더로 쓰면 AI가 PC 전체를 회사 자료로 읽는다 (대표 결정 2026-12-21) */
export function isDriveRoot(p: string): boolean {
  const s = p.trim();
  if (!s) return false;
  if (/^[\\/]+$/.test(s)) return true;
  const t = s.replace(/[\\/]+$/, '');
  return /^[a-z]:$/i.test(t) || /^\\\\[^\\/]+[\\/][^\\/]+$/.test(t);
}

export const DRIVE_ROOT_ERROR = '프로젝트 폴더로 드라이브 전체(C:\\ 같은 곳)는 쓸 수 없습니다. AI가 PC 전체를 회사 자료로 읽어 엉뚱한 프로그램을 붙잡게 됩니다. 프로젝트 전용 폴더를 고르세요.';

export function validateProjectFolder(p: string): void {
  if (isDriveRoot(p)) throw new Error(DRIVE_ROOT_ERROR);
}
