# 직무 설명서 (채용 가능 목록)

AI 직원에게 주는 지시문의 기본값. 상태: **초안 v0.1** — 실제 모델로 돌려 보며 다듬어야 함.

| 파일 | 직책 | 기본 배치 |
|---|---|---|
| `_common.md` | 공통 규칙 (모든 직원에게 앞에 붙음) | — |
| `chair.md` | CEO/의장 | Claude 상위 모델 |
| `debater.md` | 회의 참석자 규칙 (회의에 들어가는 직원에게 추가) | — |
| `pm.md` | PM | Claude 일반 모델 |
| `developer.md` | 개발자 | Codex, Gemini |
| `reviewer.md` | 리뷰어/QA | 구현자와 다른 AI |

조립 방식: `_common.md` + 직책 설명서 (+ 회의 중이면 `debater.md`).

## 출처
아래 프롬프트를 참고해 이 프로젝트의 규칙에 맞게 **새로 쓴 것**이다 (번역·복사 아님).
- `reference/agency-agents/` (MIT, msitarzewski/agency-agents)
  - `project-management/project-manager-senior.md` → pm.md
  - `engineering/engineering-minimal-change-engineer.md` → developer.md
  - `engineering/engineering-code-reviewer.md`, `testing/testing-reality-checker.md` → reviewer.md
- 의장·토론자 설명서는 `PLAN.md`의 토론 프로토콜에서 직접 작성.

## 새 역할 추가 절차
1. `reference/`에서 후보를 고른다.
2. 이 형식(역할 / 하는 일 / 반드시 지킬 것 / 하지 않는 일 / 출력 형식)으로 다시 쓴다.
3. 공통 규칙과 충돌하지 않는지 확인한다.
4. 이 표에 올린다 — 올라온 역할만 AI가 고용할 수 있다.
