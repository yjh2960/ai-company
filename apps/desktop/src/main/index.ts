import { app, BrowserWindow, dialog, ipcMain, Notification, shell } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dueReminders } from '../shared/approval.ts';
import type { AgentStatus, AppInfo, ApprovalRequest, AutopilotCommand, AutopilotEvent, AutopilotSettings, Company, OwnerAction, ProposeRequest, RunOptions, TicketAction } from '../shared/types.ts';
import { decide, readDecisionDoc, undo } from './approvals.ts';
import { DEFAULT_NOTIFY, loadNotifyPrefs, saveNotifyPrefs } from './prefs.ts';
import { docPath, listDocs, readDoc, usageSummary } from './docs.ts';
import { actOnTicket, loadTickets } from './tickets.ts';
import { AutopilotService } from './autopilot.ts';
import { detectAgents, loadCompany, proposeCompany, saveCompany } from './company.ts';
import { listMeetings, MeetingRunner, readMeetingEvents, rerunMeeting } from './meetings.ts';
import { WorkRunner } from './work.ts';
import { appPaths } from './paths.ts';
import { BrowserLogin, loginStatus } from './browserLogin.ts';

// 개발 중에는 저장소 안의 runs/·reports/·org/roles, 설치본은 문서 폴더의 "AI 회사"와 설치 파일 속 직무 설명서
const paths = appPaths({ packaged: app.isPackaged, appPath: app.getAppPath(), resourcesPath: process.resourcesPath, documents: app.getPath('documents') });
const info: AppInfo = { repoRoot: paths.dataRoot, runsDir: paths.runsDir, defaultProject: paths.defaultProject };
// AI 브라우저 로그인: 대표가 로그인 창에서 저장한 로그인 (평소 Chrome과 따로, 앱 데이터 폴더에 둔다)
const browserLoginFile = join(app.getPath('userData'), 'ai-browser-login.json');
const browserLogin = new BrowserLogin({ file: browserLoginFile, script: paths.browserLogin });
const runner = new MeetingRunner({ runsDir: info.runsDir, rolesDir: paths.rolesDir, browserServer: paths.browserServer, browserLogin: browserLoginFile });

// 회사 설정(첫 실행 가이드 결과)은 사용자 앱 데이터 폴더에 둔다
const companyFile = join(app.getPath('userData'), 'company.json');
let agents: AgentStatus[] | undefined;
const autopilot = new AutopilotService({ runner, runsDir: info.runsDir, browser: { server: paths.browserServer, login: browserLoginFile } });

let win: BrowserWindow | undefined;

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1180,
    minHeight: 720,
    show: false,
    title: 'AI 회사',
    backgroundColor: '#222428',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once('ready-to-show', () => win?.show());
  // 앱 화면 밖으로 나가지 않는다
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => {
    if (!process.env.ELECTRON_RENDERER_URL || !url.startsWith(process.env.ELECTRON_RENDERER_URL)) e.preventDefault();
  });
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(join(__dirname, '../renderer/index.html'));
}

ipcMain.handle('app:info', () => info);
ipcMain.handle('meetings:list', () => listMeetings(info.runsDir, runner.liveId));
ipcMain.handle('meetings:events', (_e, id: string) => readMeetingEvents(info.runsDir, id));
const topics = new Map<string, string>();

// 알림 설정 (인사·설정 > 화면)
const prefsFile = join(app.getPath('userData'), 'prefs.json');
let notifyPrefs = { ...DEFAULT_NOTIFY };
void loadNotifyPrefs(prefsFile).then((p) => (notifyPrefs = p));
ipcMain.handle('prefs:notify:get', () => notifyPrefs);
ipcMain.handle('prefs:notify:set', async (_e, p: Partial<typeof notifyPrefs>) => (notifyPrefs = await saveNotifyPrefs(prefsFile, p)));
const sendMeetingEvent = (id: string, event: unknown) => {
  if (win && !win.isDestroyed()) win.webContents.send('meetings:event', id, event);
  notifyApproval(id, event as { type: string; agenda?: { topic?: string } });
};

/** 회의가 끝나 결론이 결재를 기다리면 Windows 알림. 누르면 결재함의 그 건이 열린다. */
function notifyApproval(id: string, e: { type: string; agenda?: { topic?: string } }) {
  if (e.type === 'meeting.started') topics.set(id, e.agenda?.topic ?? '');
  if (e.type !== 'meeting.ended' || !Notification.isSupported() || !notifyPrefs.approval) return;
  showApprovalNotice(id, '결재할 회의 결론이 있습니다', topics.get(id) || id);
  topics.delete(id);
}

/** 결재 알림: 누르면 창을 앞으로 가져와 결재함의 그 건을 연다 */
function showApprovalNotice(id: string, title: string, body: string) {
  // 창이 뒤에 있으면 작업 표시줄 단추를 깜빡여 둔다 (창을 보면 멈춘다)
  if (win && !win.isDestroyed() && !win.isFocused()) {
    win.flashFrame(true);
    win.once('focus', () => win && !win.isDestroyed() && win.flashFrame(false));
  }
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body });
  n.on('click', () => {
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    win.webContents.send('approvals:open', id);
  });
  n.show();
}

/** 보류 다시 알림: 1분마다 보류 시각이 지난 결재를 찾아 한 번씩 알린다. 알린 것은 기억해 다시 켜도 또 알리지 않는다. */
const remindedFile = join(app.getPath('userData'), 'reminded.json');
async function checkReminders(reminded: Set<string>) {
  try {
    const due = dueReminders(await listMeetings(info.runsDir, runner.liveId), reminded);
    if (!due.length) return;
    for (const r of due) {
      reminded.add(r.key);
      // 알림을 꺼 두었으면 띄우지 않되 알린 것으로 친다 (나중에 켰을 때 한꺼번에 쏟아지지 않게)
      if (notifyPrefs.reminder) showApprovalNotice(r.id, '보류했던 결재를 다시 볼 시간입니다', r.topic);
    }
    await writeFile(remindedFile, JSON.stringify([...reminded].slice(-500)), 'utf8');
  } catch {
    // 알림 확인이 실패해도 앱 동작에는 지장 없다 (다음 분에 다시 본다)
  }
}
async function startReminders() {
  let saved: string[] = [];
  try {
    saved = JSON.parse(await readFile(remindedFile, 'utf8')) as string[];
  } catch {
    // 처음 실행
  }
  const reminded = new Set(Array.isArray(saved) ? saved : []);
  void checkReminders(reminded);
  setInterval(() => void checkReminders(reminded), 60_000);
}

const approvalDeps = {
  runsDir: info.runsDir,
  defaultProject: info.defaultProject,
  startFollowUp: (o: RunOptions) => {
    if (autopilot.status().running) throw new Error('자율 모드가 켜져 있어 재회의를 열 수 없습니다. 자율 모드를 멈춘 뒤 다시 누르세요');
    return runner.start(o, sendMeetingEvent);
  },
  stopIfLive: async (id: string) => {
    if (runner.liveId === id) await runner.stop();
  },
};
ipcMain.handle('approvals:decide', (_e, id: string, r: ApprovalRequest) => decide(approvalDeps, id, r));
ipcMain.handle('approvals:undo', (_e, id: string) => undo(approvalDeps, id));
ipcMain.handle('approvals:doc', (_e, id: string) => readDecisionDoc(info.runsDir, id));

// 보고서함 (읽기만)
const docDirs = { runsDir: info.runsDir, reportsDir: paths.reportsDir, liveAutopilot: () => autopilot.runId };
ipcMain.handle('docs:list', (_e, query?: string) => listDocs(docDirs, typeof query === 'string' ? query.slice(0, 200) : ''));
ipcMain.handle('docs:read', (_e, id: string) => readDoc(docDirs, id));
ipcMain.handle('docs:usage', () => usageSummary(docDirs));
ipcMain.handle('tickets:list', () => loadTickets(info.runsDir));
// 구현 단계: 담당 AI가 작업 폴더에서 고치고, 리뷰어가 검토하고, 대표가 병합을 결재한다
const work = new WorkRunner({ runsDir: info.runsDir, company: () => loadCompany(companyFile), onChange: () => win && !win.isDestroyed() && win.webContents.send('tickets:changed') });
ipcMain.handle('work:start', (_e, id: string) => work.start(String(id)));
ipcMain.handle('work:stop', (_e, id: string) => work.stop(String(id)));
ipcMain.handle('work:merge', (_e, id: string) => work.merge(String(id)));
ipcMain.handle('work:discard', (_e, id: string) => work.discard(String(id)));
ipcMain.handle('tickets:act', async (_e, a: TicketAction) => {
  const company = await loadCompany(companyFile);
  if (!company) throw new Error('먼저 첫 실행 가이드로 회사를 설정하세요');
  return actOnTicket(info.runsDir, company, a);
});
ipcMain.handle('docs:reveal', (_e, id: string) => shell.showItemInFolder(docPath(docDirs, id)));
ipcMain.handle('meetings:start', (_e, opts: RunOptions) => {
  if (autopilot.status().running) throw new Error('자율 모드가 켜져 있는 동안에는 직접 안건을 올릴 수 없습니다');
  return runner.start(opts, sendMeetingEvent);
});
ipcMain.handle('meetings:stop', () => runner.stop());
ipcMain.handle('meetings:rerun', (_e, id: string) => {
  if (autopilot.status().running) throw new Error('자율 모드가 켜져 있는 동안에는 회의를 다시 열 수 없습니다');
  return rerunMeeting(runner, info.runsDir, id, info.defaultProject, sendMeetingEvent);
});
ipcMain.handle('meetings:control', (_e, id: string, action: OwnerAction) => runner.control(id, action));
ipcMain.handle('company:get', () => loadCompany(companyFile));
ipcMain.handle('company:detect', async () => (agents = await detectAgents()));
ipcMain.handle('company:propose', async (_e, req: ProposeRequest) => {
  const available = Object.fromEntries((agents ?? (agents = await detectAgents())).filter((a) => a.ok).map((a) => [a.kind, a.models]));
  return proposeCompany(req, available);
});
ipcMain.handle('company:save', (_e, c: Company) => saveCompany(companyFile, c));
ipcMain.handle('autopilot:status', () => autopilot.status());
ipcMain.handle('autopilot:start', async (_e, s: AutopilotSettings) => {
  const company = await loadCompany(companyFile);
  if (!company) throw new Error('먼저 첫 실행 가이드로 회사를 설정하세요');
  await autopilot.start(company, s, (e) => {
    if (win && !win.isDestroyed()) win.webContents.send('autopilot:event', e);
    notifyStopped(e);
  }, sendMeetingEvent);
});

/** 밤새 돌다 멈추면 Windows 알림으로 결재할 회의 수를 알린다 */
function notifyStopped(e: AutopilotEvent) {
  if (e.type !== 'autopilot.stopped' || !Notification.isSupported() || !notifyPrefs.autopilot) return;
  const n = Number(e.cycles ?? 0);
  new Notification({ title: '자율 모드가 멈췄습니다', body: n ? `회의 ${n}건이 결재를 기다립니다.` : '새로 연 회의는 없습니다.' }).show();
}

ipcMain.handle('autopilot:stop', () => autopilot.stop());
ipcMain.handle('autopilot:control', (_e, c: AutopilotCommand) => autopilot.control(c));
ipcMain.handle('dialog:pickFolder', async () => {
  const r = await dialog.showOpenDialog(win!, { title: 'AI가 근거로 읽을 프로젝트 폴더', properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0] ?? null;
});
ipcMain.handle('browserLogin:status', () => loginStatus(browserLoginFile));
ipcMain.handle('browserLogin:open', () => browserLogin.open());
ipcMain.handle('browserLogin:clear', () => browserLogin.clear());

// Windows 알림에 앱 이름이 보이게
if (process.platform === 'win32') app.setAppUserModelId('AI 회사');
void app.whenReady().then(() => {
  createWindow();
  void startReminders();
});

// 창을 닫으면 진행 중인 회의의 AI 프로세스도 함께 끝낸다
app.on('window-all-closed', () => {
  // 로그인 창이 열려 있으면 지금까지 한 로그인을 저장하고 닫게 한다
  browserLogin.close();
  void autopilot
    .stop()
    .then(() => runner.stop())
    .then(() => (work.busyId ? work.stop(work.busyId) : undefined))
    .finally(() => app.quit());
});
