import { contextBridge, ipcRenderer } from 'electron';
import type { AutopilotEvent, DesktopApi, MeetingEvent } from '../shared/types.ts';

// 화면에는 이 함수들만 열어 준다 (Node·파일 시스템에 직접 접근하지 못함)
const api: DesktopApi = {
  info: () => ipcRenderer.invoke('app:info'),
  listMeetings: () => ipcRenderer.invoke('meetings:list'),
  meetingEvents: (id) => ipcRenderer.invoke('meetings:events', id),
  startMeeting: (opts) => ipcRenderer.invoke('meetings:start', opts),
  stopMeeting: () => ipcRenderer.invoke('meetings:stop'),
  controlMeeting: (id, action) => ipcRenderer.invoke('meetings:control', id, action),
  rerunMeeting: (id) => ipcRenderer.invoke('meetings:rerun', id),
  pickFolder: () => ipcRenderer.invoke('dialog:pickFolder'),
  browserLoginStatus: () => ipcRenderer.invoke('browserLogin:status'),
  openBrowserLogin: () => ipcRenderer.invoke('browserLogin:open'),
  clearBrowserLogin: () => ipcRenderer.invoke('browserLogin:clear'),
  getCompany: () => ipcRenderer.invoke('company:get'),
  detectAgents: () => ipcRenderer.invoke('company:detect'),
  proposeOrg: (req) => ipcRenderer.invoke('company:propose', req),
  saveCompany: (c) => ipcRenderer.invoke('company:save', c),
  autopilotStatus: () => ipcRenderer.invoke('autopilot:status'),
  startAutopilot: (s) => ipcRenderer.invoke('autopilot:start', s),
  stopAutopilot: () => ipcRenderer.invoke('autopilot:stop'),
  controlAutopilot: (c) => ipcRenderer.invoke('autopilot:control', c),
  onAutopilotEvent: (cb) => {
    const handler = (_e: unknown, event: AutopilotEvent) => cb(event);
    ipcRenderer.on('autopilot:event', handler);
    return () => ipcRenderer.removeListener('autopilot:event', handler);
  },
  decide: (id, r) => ipcRenderer.invoke('approvals:decide', id, r),
  getNotifyPrefs: () => ipcRenderer.invoke('prefs:notify:get'),
  setNotifyPrefs: (p) => ipcRenderer.invoke('prefs:notify:set', p),
  undoDecision: (id) => ipcRenderer.invoke('approvals:undo', id),
  decisionDoc: (id) => ipcRenderer.invoke('approvals:doc', id),
  listDocs: (query) => ipcRenderer.invoke('docs:list', query),
  readDoc: (id) => ipcRenderer.invoke('docs:read', id),
  usageSummary: () => ipcRenderer.invoke('docs:usage'),
  revealDoc: (id) => ipcRenderer.invoke('docs:reveal', id),
  listTickets: () => ipcRenderer.invoke('tickets:list'),
  actOnTicket: (a) => ipcRenderer.invoke('tickets:act', a),
  startWork: (id) => ipcRenderer.invoke('work:start', id),
  stopWork: (id) => ipcRenderer.invoke('work:stop', id),
  mergeWork: (id) => ipcRenderer.invoke('work:merge', id),
  discardWork: (id) => ipcRenderer.invoke('work:discard', id),
  onTicketsChanged: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('tickets:changed', handler);
    return () => ipcRenderer.removeListener('tickets:changed', handler);
  },
  onOpenApproval: (cb) => {
    const handler = (_e: unknown, id: string) => cb(id);
    ipcRenderer.on('approvals:open', handler);
    return () => ipcRenderer.removeListener('approvals:open', handler);
  },
  onMeetingEvent: (cb) => {
    const handler = (_e: unknown, id: string, event: MeetingEvent) => cb(id, event);
    ipcRenderer.on('meetings:event', handler);
    return () => ipcRenderer.removeListener('meetings:event', handler);
  },
};

contextBridge.exposeInMainWorld('api', api);
