// electron/preload.ts
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('workApi', {
  // DB
  getDayEntries: (day: string) => ipcRenderer.invoke('db:get-day', day),
  saveEntries: (entries: any[]) => ipcRenderer.invoke('db:save-entries', entries),
  getSummary: (day: string) => ipcRenderer.invoke('db:get-summary', day),
  getDays: () => ipcRenderer.invoke('db:get-days'),
  getRecent: (limit?: number) => ipcRenderer.invoke('db:get-recent', limit),
  getRecentToday: (limit?: number) => ipcRenderer.invoke('db:get-recent-today', limit),
  getSettings: () => ipcRenderer.invoke('db:get-settings'),
  saveSettings: (s: any) => ipcRenderer.invoke('db:save-settings', s),
  deleteEntry: (day: string, start: string) => ipcRenderer.invoke('db:delete-entry', day, start),
  // External logged status
  getExternalLogged: (day: string) => ipcRenderer.invoke('db:get-external-logged', day),
  setExternalLogged: (day: string, exported: boolean) => ipcRenderer.invoke('db:set-external-logged', day, exported),
  importExternal: (raw: string) => ipcRenderer.invoke('db:import-external', raw),
  getFlexBalance: () => ipcRenderer.invoke('stats:flex-balance'),
  getAppVersion: () => ipcRenderer.invoke('app:get-version'),
  getUpdateStatus: () => ipcRenderer.invoke('update:get-status'),
  restartToUpdate: () => ipcRenderer.invoke('update:restart'),
  onUpdateStatus: (cb: (s: { state: string; version?: string }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, s: { state: string; version?: string }) => cb(s);
    ipcRenderer.on('update:status', handler);
    return () => ipcRenderer.removeListener('update:status', handler);
  },

  // Backlog queue
  getPendingSlots: () => ipcRenderer.invoke('queue:get'),
  submitSlots: (payload: { slots: string[], description: string, category: string }) =>
    ipcRenderer.invoke('queue:submit', payload),

  // Azure auth
  getAuthStatus: () => ipcRenderer.invoke('auth:get-status'),
  signInMicrosoft: () => ipcRenderer.invoke('auth:signin'),
  signOutMicrosoft: () => ipcRenderer.invoke('auth:signout'),
  jiraSearchIssues: (term: string) => ipcRenderer.invoke('jira:search-issues', { term }),
  jiraLogWorklog: (day: string) => ipcRenderer.invoke('jira:log-worklog', { day }),
  jiraGetLoggedWorklogs: (day: string) => ipcRenderer.invoke('jira:get-logged-worklogs', { day }),
  jiraUnsetAfstemt: (day: string) => ipcRenderer.invoke('jira:unset-afstemt', { day }),
  jiraVerifyIdentity: (payload?: { connection?: unknown }) => ipcRenderer.invoke('jira:verify-identity', payload ?? {}),
  jiraBrowserLogin: (baseUrl: string) => ipcRenderer.invoke('jira:browser-login', { base_url: baseUrl }),

  // Events from main (interval reminders, tray actions)
  onPrompt: (cb: (d: any) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, d: any) => cb(d);
    ipcRenderer.on('prompt:open', handler);
    return () => ipcRenderer.removeListener('prompt:open', handler);
  },
  onFocus: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on('app:focus', handler);
    return () => ipcRenderer.removeListener('app:focus', handler);
  },
  onAppReady: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.once('app:ready', handler);
    return () => ipcRenderer.removeListener('app:ready', handler);
  },
  // Queue update event (pending slots rebuilt)
  onQueueUpdated: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on('queue:updated', handler);
    return () => ipcRenderer.removeListener('queue:updated', handler);
  },
  // Navigation events
  onNavigateToday: (cb: (day: string) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, d: { day: string }) => cb(d.day);
    ipcRenderer.on('navigate:today', handler);
    return () => ipcRenderer.removeListener('navigate:today', handler);
  },
  onDialogOpenLog: (cb: (d: { slot?: string; source?: string }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, d: { slot?: string; source?: string }) => cb(d ?? {});
    ipcRenderer.on('dialog:open-log', handler);
    return () => ipcRenderer.removeListener('dialog:open-log', handler);
  },
  onDialogOpenLogAll: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on('dialog:open-log-all', handler);
    return () => ipcRenderer.removeListener('dialog:open-log-all', handler);
  },
  // Window controls
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  toggleMaximizeWindow: () => ipcRenderer.invoke('window:toggle-maximize'),
  closeWindow: () => ipcRenderer.invoke('window:close'),
  onMaximizeState: (cb: (state: { maximized: boolean }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, d: { maximized: boolean }) => cb(d);
    ipcRenderer.on('window:maximize-state', handler);
    return () => ipcRenderer.removeListener('window:maximize-state', handler);
  }
  ,
  // Dynamic island window modes
  getIslandMode: () => ipcRenderer.invoke('island:get-mode'),
  setIslandMode: (mode: string, opts?: { focus?: boolean }) => ipcRenderer.invoke('island:set-mode', { mode, focus: !!opts?.focus }),
  resizeIsland: (height: number) => ipcRenderer.invoke('island:resize', { height }),
  setIslandCompactIdle: (idle: boolean) => ipcRenderer.invoke('island:set-compact-idle', { idle }),
  pointerDrag: (phase: 'start' | 'move' | 'end', kind?: string) => ipcRenderer.send('window:pointer-drag', { phase, kind }),
  onWindowMode: (cb: (d: { mode: string }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, d: { mode: string }) => cb(d);
    ipcRenderer.on('window:mode', handler);
    return () => ipcRenderer.removeListener('window:mode', handler);
  },
  onIslandPulse: (cb: (d: { kind: string; slot?: string }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, d: { kind: string; slot?: string }) => cb(d);
    ipcRenderer.on('island:pulse', handler);
    return () => ipcRenderer.removeListener('island:pulse', handler);
  },
  onSnapHint: (cb: (d: { active: boolean }) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, d: { active: boolean }) => cb(d);
    ipcRenderer.on('island:snap-hint', handler);
    return () => ipcRenderer.removeListener('island:snap-hint', handler);
  }
  ,
  // Logging bridge
  logWrite: (level: string, message: string, meta?: any) => ipcRenderer.invoke('log:write', { level, message, meta })
});
