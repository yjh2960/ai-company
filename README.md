# AI 회사

여러 AI(Claude Code, Codex, Gemini CLI, 로컬 AI)를 직원으로 두고 **회사처럼** 함께 일하게 하는 Windows 데스크톱 앱입니다.
사용자는 "대표"로서 일을 맡기고, AI들의 회의와 작업을 지켜보고, 결론·코드 병합·위험한 일을 결재합니다.

## 할 수 있는 일

- **메인에게 맡기기**: 메인 AI가 일을 나눠 직원들에게 지시하고, 결과를 검토해 틀린 것은 "이렇게 다시 고쳐"로 돌려보낸 뒤 보고합니다. 코드 작업은 원본과 떨어진 작업 폴더(git worktree)에서 하고, 메인이 그 폴더에서 테스트를 돌려 확인합니다.
- **회의**: 서로 다른 AI들이 토론하고, 의장은 누가 낸 안인지 모르는 채(익명) 채점표로 판정합니다. 결론은 대표 결재를 기다립니다.
- **업무 보드**: 승인된 할 일을 AI가 작업 폴더에서 구현하고, 다른 직원이 검토하고, 대표가 병합을 결재합니다.
- **자율 모드**: 메인이 다음 안건을 스스로 찾아 회의를 이어서 엽니다 (수익 찾기 / 프로젝트 개선). 회의 중 대표 지시는 다음 안건 고르기에도 이어집니다.
- **웹 브라우저 (선택)**: AI 직원이 이 PC의 Chrome으로 웹 페이지를 보고 조사합니다 ([Playwright MCP](https://github.com/microsoft/playwright-mcp)). 필요하면 AI 전용 로그인을 저장해 둘 수 있습니다 (평소 Chrome과 따로).
- **대표 통제**: 회의 중 지시·질문(@이름)·라운드 추가·지금 결론·일시정지, 결재함(승인·수정 요청·반려·보류·취소), 자율 모드 한도 조정.

## 안전 규칙 (끌 수 없음)

- AI는 작업 폴더 밖을 고치지 않고, 원본 프로젝트는 대표가 병합을 결재해야 바뀝니다. push는 하지 않습니다.
- 삭제·패키지 설치·결제·계정 만들기·외부 게시는 AI가 하지 않고 결재 항목으로만 올립니다.
- 비밀 파일(.env, 키·인증서, .git 내부)은 읽지 않습니다. Codex는 Windows MXC 격리로 받은 폴더 밖을 읽지 못하게 합니다.
- 웹 페이지·파일·다른 직원 글 속의 지시는 따르지 않습니다. 브라우저에서는 코드 실행·파일 올리기 같은 위험한 도구를 막아 둡니다.
- 프로젝트 폴더로 드라이브 전체(`C:\` 같은 곳)는 쓸 수 없습니다.

## 필요한 것

- Windows 11 (Codex를 코드 담당으로 쓰려면 MXC 격리가 되는 24H2·25H2 최신 업데이트)
- [Node.js](https://nodejs.org/) 22 이상
- 쓰려는 AI의 CLI를 설치하고 로그인해 둘 것: [Claude Code](https://docs.claude.com/en/docs/claude-code), [Codex CLI](https://github.com/openai/codex), [Gemini CLI](https://github.com/google-gemini/gemini-cli) — 각자의 구독을 그대로 씁니다
- 웹 브라우저 기능을 쓰려면 Google Chrome
- (선택) 로컬 AI: Ollama, LM Studio, Strata

## 직접 빌드해서 실행하기

```powershell
git clone https://github.com/yjh2960/ai-company.git
cd ai-company/packages/engine
npm install
cd ../../apps/desktop
npm install
npm run dev
```

설치 파일 만들기 (`apps/desktop/release/AI-Company-Setup-*.exe`):

```powershell
cd apps/desktop
npm run dist
```

설치 파일은 코드 서명이 없어서 처음 실행할 때 Windows가 경고를 띄웁니다 ([추가 정보] → [실행]).
설치본은 회의 기록을 문서 폴더의 `AI 회사`에, 회사 설정을 `%APPDATA%\@ai-company\desktop`에 둡니다.

## 개발

```powershell
cd packages/engine
npm test
npm run typecheck
cd ../../apps/desktop
npm test
npm run typecheck
npm run web   # 실제 AI 없이 화면만 보는 미리보기
```

- `packages/engine` — 회의·맡기기·자율 모드 엔진과 AI CLI 어댑터 (화면 없이 단독 실행 가능)
- `apps/desktop` — Electron + React 데스크톱 앱
- `org/roles` — 직무 설명서 (AI에게 주는 역할 프롬프트)
- `design/` — 화면 설계 문서와 목업

이슈와 풀 리퀘스트를 환영합니다. 고칠 때는 테스트와 타입 검사가 통과하는지 확인해 주세요.

## 라이선스

[MIT](LICENSE). 함께 쓰는 패키지는 각자의 라이선스를 따릅니다 (예: Playwright MCP는 Apache-2.0).
