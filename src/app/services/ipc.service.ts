import { Injectable, signal, inject } from '@angular/core';
import { Router } from '@angular/router';

export interface SummaryRow { description: string; category: string; slots: number; minutes: number; }
export interface AuthStatus {
  configured: boolean;
  signedIn: boolean;
  method: 'device-code';
  username?: string;
  name?: string;
  tenantId?: string;
  clientId?: string;
  error?: string;
}

export interface JiraIssueSuggestion {
  key: string;
  summary: string;
  iconUrl: string;
  assigneeAccountId?: string;
  assigneeDisplayName?: string;
  reporterAccountId?: string;
  reporterDisplayName?: string;
  coAssigneeAccountIds?: string[];
  coAssigneeDisplayNames?: string[];
  isCurrentUserAssignee?: boolean;
  isCurrentUserCoAssignee?: boolean;
  isCurrentUserReporter?: boolean;
}

export interface JiraWorklogEntry {
  key: string;
  seconds: number;
  success: boolean;
  error?: string;
}

export interface JiraWorklogResult {
  ok: boolean;
  results?: JiraWorklogEntry[];
  error?: string;
}

export interface JiraUnsetAfstemtResult {
  ok: boolean;
  day?: string;
  exported?: boolean;
  removed?: number;
  total?: number;
  error?: string;
}

export interface JiraLoggedWorklogPreview {
  key: string;
  worklogId: string;
  summary?: string;
  seconds: number;
  started?: string;
  logged_at?: string;
}

export interface JiraIdentityResult {
  ok: boolean;
  accountId?: string;
  displayName?: string;
  emailAddress?: string;
  error?: string;
}

/** Used when no Jira URL is entered; mirrors DEFAULT_JIRA_BASE_URL in electron/jira-client.ts. */
export const DEFAULT_JIRA_BASE_URL = 'https://jyskebank.atlassian.net';
/** Mirrors electron/jira-client.ts: used when no project keys are entered. */
export const DEFAULT_JIRA_PROJECT_KEYS = ['TEAMJYFWEB', 'JFFSUP'];

/** A Jira Cloud site authenticated with a session cookie captured via browser login. */
export interface JiraConnection {
  id: string;
  name: string;
  base_url: string;
  project_key: string;
  token: string;
}

export interface JiraBrowserLoginResult {
  ok: boolean;
  token?: string;
  expiresAt?: number;
  cancelled?: boolean;
  error?: string;
}

export interface FlexDay {
  plannedMinutes: number;
  workedMinutes: number;
  outsideScheduleMinutes: number;
  flexMinutes: number;
  deltaMinutes: number;
}

export interface FlexBalance {
  enabled: boolean;
  balanceMinutes?: number;
  fromDay?: string;
  days?: Record<string, FlexDay>;
}

export type WindowMode = 'compact' | 'expanded' | 'detached';
export type PointerDragKind = 'move' | 'resize-e' | 'resize-s' | 'resize-se';
export interface IslandPulse { kind: 'slot' | 'stale'; slot?: string; at: number; }

function isWindowMode(v: unknown): v is WindowMode {
  return v === 'compact' || v === 'expanded' || v === 'detached';
}

/** Mirrors UpdateStatus in electron/auto-update.ts. */
export type UpdateStatus =
  | { state: 'idle' }
  | { state: 'downloading' }
  | { state: 'ready'; version?: string };

function toUpdateStatus(v: unknown): UpdateStatus {
  const s = v as { state?: unknown; version?: unknown } | null;
  if (s?.state === 'downloading') return { state: 'downloading' };
  if (s?.state === 'ready') return { state: 'ready', version: typeof s.version === 'string' ? s.version : undefined };
  return { state: 'idle' };
}

declare global {
  interface Window {
    workApi: {
      getDayEntries(day: string): Promise<any[]>;
      saveEntries(entries: any[]): Promise<void>;
      getSummary(day: string): Promise<any[]>;
      getDays(): Promise<any[]>;
      getRecent(limit?: number): Promise<any[]>;
      getRecentToday?(limit?: number): Promise<any[]>;
      getPendingSlots(): Promise<string[]>;
      getSettings(): Promise<any>;
      saveSettings(settings: any): Promise<void>;
      submitSlots(payload: { slots: string[]; description: string; category: string }): Promise<{ ok: boolean; error?: string; created?: Array<{ day: string; start: string }> }>;
      deleteEntry(day: string, start: string): Promise<{ ok: boolean; removed?: number; error?: string }>;
      onPrompt(cb: (d: { slot?: string; source?: string }) => void): (() => void) | void;
      onFocus(cb: () => void): (() => void) | void;
      onAppReady?: (cb: () => void) => (() => void) | void;
      onQueueUpdated?(cb: () => void): (() => void) | void;
      minimizeWindow?(): Promise<{ ok: boolean }>;
      toggleMaximizeWindow?(): Promise<{ ok: boolean; maximized?: boolean }>;
      closeWindow?(): Promise<{ ok: boolean }>;
      onMaximizeState?(cb: (s: { maximized: boolean }) => void): (() => void) | void;
      getExternalLogged?(day: string): Promise<{ day: string; exported: boolean }>;
      setExternalLogged?(day: string, exported: boolean): Promise<{ day: string; exported: boolean }>;
      importExternal?(raw: string): Promise<{ ok: boolean; imported?: number; skipped?: number; details?: { line: number; reason: string }[]; error?: string }>;
      getFlexBalance?(): Promise<FlexBalance>;
      getAppVersion?(): Promise<string>;
      getUpdateStatus?(): Promise<UpdateStatus>;
      restartToUpdate?(): Promise<{ ok: boolean }>;
      onUpdateStatus?(cb: (s: UpdateStatus) => void): (() => void) | void;
      getAuthStatus?(): Promise<AuthStatus>;
      signInMicrosoft?(): Promise<{ ok: boolean; error?: string; status?: AuthStatus }>;
      signOutMicrosoft?(): Promise<{ ok: boolean; error?: string; status?: AuthStatus }>;
      jiraSearchIssues?(term: string): Promise<{ ok: boolean; items?: JiraIssueSuggestion[]; error?: string }>;
      jiraLogWorklog?(day: string): Promise<JiraWorklogResult>;
      jiraGetLoggedWorklogs?(day: string): Promise<{ ok: boolean; items?: JiraLoggedWorklogPreview[]; error?: string }>;
      jiraUnsetAfstemt?(day: string): Promise<JiraUnsetAfstemtResult>;
      jiraVerifyIdentity?(payload?: { connection?: JiraConnection }): Promise<JiraIdentityResult>;
      jiraBrowserLogin?(baseUrl: string): Promise<JiraBrowserLoginResult>;
      getIslandMode?(): Promise<{ mode: string }>;
      setIslandMode?(mode: WindowMode, opts?: { focus?: boolean }): Promise<{ ok: boolean; mode: string }>;
      resizeIsland?(height: number): Promise<{ ok: boolean }>;
      setIslandCompactIdle?(idle: boolean): Promise<{ ok: boolean }>;
      pointerDrag?(phase: 'start' | 'move' | 'end', kind?: PointerDragKind): void;
      onWindowMode?(cb: (d: { mode: string }) => void): (() => void) | void;
      onIslandPulse?(cb: (d: { kind: string; slot?: string }) => void): (() => void) | void;
      onSnapHint?(cb: (d: { active: boolean }) => void): (() => void) | void;
    };
  }
}

@Injectable({ providedIn: 'root' })
export class IpcService {
  days = signal<{ day: string; slots: number }[]>([]);
  dayEntries = signal<any[]>([]);
  summary = signal<SummaryRow[]>([]);
  pendingSlots = signal<string[]>([]);
  pendingLastLoadedAt = signal<number | null>(null);
  recent = signal<any[]>([]);
  settings = signal<any | null>(null);
  authStatus = signal<AuthStatus>({ configured: false, signedIn: false, method: 'device-code' });
  lastPromptSlot = signal<string | null>(null);
  lastPromptSource = signal<string | null>(null);
  preselectedSlots = signal<string[] | null>(null);
  windowMaximized = signal<boolean>(false);
  bulkSelectAllFlag = signal(false);
  dayExported = signal<Map<string, boolean>>(new Map());
  windowMode = signal<WindowMode>('compact');
  islandPulse = signal<IslandPulse | null>(null);
  snapHint = signal(false);
  flexBalance = signal<FlexBalance>({ enabled: false });
  updateStatus = signal<UpdateStatus>({ state: 'idle' });
  private latestLoadDayRequest = 0;

  constructor() {
    const router = inject(Router);
    window.workApi.onPrompt((d) => {
      this.lastPromptSource.set(typeof d?.source === 'string' ? d.source : null);
      if (d && typeof d.slot === 'string') {
        this.lastPromptSlot.set(d.slot);
        const current = this.pendingSlots();
        if (!current.includes(d.slot)) this.pendingSlots.set([...current, d.slot].sort());
      }
      this.loadPending();
    });
    window.workApi.onFocus(() => this.loadPending());
    this.refreshDays();
    this.loadPending();
    this.loadRecent();
    this.loadSettings();
    this.loadAuthStatus();
    try {
      window.workApi.onAppReady?.(() => {
        if (!this.settings()) this.loadSettings();
      });
      window.workApi.onQueueUpdated?.(() => this.loadPending());
      window.workApi.onMaximizeState?.((s) => this.windowMaximized.set(!!s.maximized));
      window.workApi.getIslandMode?.().then((r) => { if (isWindowMode(r?.mode)) this.windowMode.set(r.mode); });
      window.workApi.onWindowMode?.((d) => { if (isWindowMode(d?.mode)) this.windowMode.set(d.mode); });
      window.workApi.onSnapHint?.((d) => this.snapHint.set(!!d?.active));
      window.workApi.onUpdateStatus?.((s) => this.updateStatus.set(toUpdateStatus(s)));
      window.workApi.getUpdateStatus?.()
        .then((s) => { if (this.updateStatus().state === 'idle') this.updateStatus.set(toUpdateStatus(s)); })
        .catch(() => { /* updater status is optional */ });
      window.workApi.onIslandPulse?.((d) => {
        const kind = d?.kind === 'stale' ? 'stale' : 'slot';
        this.islandPulse.set({ kind, slot: typeof d?.slot === 'string' ? d.slot : undefined, at: Date.now() });
      });
      (window.workApi as any).onNavigateToday?.((day: string) => {
        if (day) router.navigate(['/summary', day]);
      });
      (window.workApi as any).onDialogOpenLogAll?.(() => {
        this.bulkSelectAllFlag.set(true);
      });
    } catch {
      // ignore optional hooks
    }
  }

  refreshDays() {
    window.workApi.getDays().then((list) => {
      const exportMap = new Map<string, boolean>();
      for (const d of list) {
        if (d.day) exportMap.set(d.day, !!(d as any).exported);
      }
      this.dayExported.set(exportMap);
      this.days.set(list.map((d: any) => ({ day: d.day, slots: d.slots })));
    }).catch((err) => {
      console.error('[ipc] refreshDays failed', err);
      this.days.set([]);
      this.dayExported.set(new Map());
    });
  }

  getDays(): Promise<any[]> {
    return window.workApi.getDays();
  }

  loadDay(day: string): Promise<void> {
    const requestId = ++this.latestLoadDayRequest;
    const isCurrent = () => requestId === this.latestLoadDayRequest;
    const entriesP = window.workApi.getDayEntries(day)
      .then((entries) => {
        if (isCurrent()) this.dayEntries.set(entries);
      })
      .catch((err) => {
        console.error('[ipc] loadDay entries failed', { day, err });
        if (isCurrent()) this.dayEntries.set([]);
      });
    const summaryP = window.workApi.getSummary(day)
      .then((summary) => {
        if (isCurrent()) this.summary.set(summary);
      })
      .catch((err) => {
        console.error('[ipc] loadDay summary failed', { day, err });
        if (isCurrent()) this.summary.set([]);
      });
    if (window.workApi.getExternalLogged) {
      window.workApi.getExternalLogged(day).then((resp) => {
        if (!isCurrent()) return;
        const m = new Map(this.dayExported());
        m.set(day, !!resp.exported);
        this.dayExported.set(m);
      }).catch((err) => {
        console.error('[ipc] loadDay external logged failed', { day, err });
      });
    }
    return Promise.all([entriesP, summaryP]).then(() => { this.loadFlexBalance(); });
  }

  loadFlexBalance(): Promise<void> {
    if (!window.workApi.getFlexBalance) return Promise.resolve();
    return window.workApi.getFlexBalance()
      .then((balance) => this.flexBalance.set(balance ?? { enabled: false }))
      .catch((err) => {
        console.error('[ipc] loadFlexBalance failed', err);
        this.flexBalance.set({ enabled: false });
      });
  }

  loadRecent() {
    if (window.workApi.getRecentToday) {
      window.workApi.getRecentToday(20)
        .then(this.recent.set)
        .catch((err) => {
          console.error('[ipc] loadRecent today failed', err);
          this.recent.set([]);
        });
    } else {
      window.workApi.getRecent(20)
        .then(this.recent.set)
        .catch((err) => {
          console.error('[ipc] loadRecent failed', err);
          this.recent.set([]);
        });
    }
  }

  loadPending() {
    window.workApi.getPendingSlots().then((list) => {
      this.pendingSlots.set(list);
      this.pendingLastLoadedAt.set(Date.now());
    }).catch((err) => {
      console.error('[ipc] loadPending failed', err);
      this.pendingSlots.set([]);
      this.pendingLastLoadedAt.set(Date.now());
    });
  }

  loadSettings() {
    window.workApi.getSettings()
      .then(this.settings.set)
      .catch((err) => {
        console.error('[ipc] loadSettings failed', err);
        setTimeout(() => {
          window.workApi.getSettings()
            .then(this.settings.set)
            .catch((e2) => console.error('[ipc] second loadSettings attempt failed', e2));
        }, 500);
      });
  }

  saveSettings(s: any) {
    return window.workApi.saveSettings(s)
      .then((resp: any) => {
        if (resp && resp.settings) this.settings.set(resp.settings);
        else this.loadSettings();
        this.loadPending();
        this.loadFlexBalance();
        return resp;
      })
      .catch((err) => {
        console.error('[ipc] saveSettings failed', err);
        throw err;
      });
  }

  getAppVersion(): Promise<string> {
    return window.workApi.getAppVersion?.()
      .catch((err) => {
        console.error('[ipc] getAppVersion failed', err);
        return '';
      }) ?? Promise.resolve('');
  }

  loadAuthStatus() {
    return window.workApi.getAuthStatus?.()
      .then((status) => {
        if (status) this.authStatus.set(status);
        return status;
      })
      .catch((err) => {
        console.error('[ipc] loadAuthStatus failed', err);
        return undefined;
      });
  }

  signInMicrosoft() {
    return window.workApi.signInMicrosoft?.()
      .then((resp) => {
        if (resp?.status) this.authStatus.set(resp.status);
        return resp;
      })
      .catch((err) => {
        console.error('[ipc] signInMicrosoft failed', err);
        throw err;
      });
  }

  signOutMicrosoft() {
    return window.workApi.signOutMicrosoft?.()
      .then((resp) => {
        if (resp?.status) this.authStatus.set(resp.status);
        return resp;
      })
      .catch((err) => {
        console.error('[ipc] signOutMicrosoft failed', err);
        throw err;
      });
  }

  submitPending(slots: string[], description: string, category: string) {
    return window.workApi.submitSlots({ slots, description, category })
      .then((resp) => {
        if (!resp?.ok) throw new Error(resp?.error || 'submitPending failed');
        this.loadPending();
        this.refreshDays();
        return resp.created ?? [];
      });
  }

  deleteEntry(day: string, start: string) {
    return window.workApi.deleteEntry(day, start)
      .then((resp) => {
        if (!resp?.ok) throw new Error(resp?.error || 'deleteEntry failed');
        this.loadDay(day);
        this.refreshDays();
        this.loadPending();
      })
      .catch((err) => {
        console.error('[ipc] deleteEntry failed', err);
        throw err;
      });
  }

  minimizeWindow() { return window.workApi.minimizeWindow?.(); }
  toggleMaximizeWindow() {
    return window.workApi.toggleMaximizeWindow?.().then((r) => {
      if (r?.maximized !== undefined) this.windowMaximized.set(!!r.maximized);
    });
  }
  closeWindow() { return window.workApi.closeWindow?.(); }
  restartToUpdate() { return window.workApi.restartToUpdate?.(); }

  setWindowMode(mode: WindowMode, opts?: { focus?: boolean }) {
    this.windowMode.set(mode);
    return window.workApi.setIslandMode?.(mode, opts)
      .then((r) => { if (isWindowMode(r?.mode)) this.windowMode.set(r.mode); })
      .catch((err) => console.error('[ipc] setWindowMode failed', err));
  }
  resizeIsland(height: number) { return window.workApi.resizeIsland?.(height); }
  setIslandCompactIdle(idle: boolean) { return window.workApi.setIslandCompactIdle?.(idle); }
  pointerDrag(phase: 'start' | 'move' | 'end', kind?: PointerDragKind) { window.workApi.pointerDrag?.(phase, kind); }

  setDayExported(day: string, exported: boolean) {
    if (!day || !window.workApi.setExternalLogged) return Promise.resolve();
    return window.workApi.setExternalLogged(day, exported)
      .then((resp) => {
        const m = new Map(this.dayExported());
        m.set(day, !!resp.exported);
        this.dayExported.set(m);
        this.refreshDays();
      })
      .catch((err) => {
        console.error('[ipc] setDayExported failed', err);
        throw err;
      });
  }

  importExternal(raw: string) {
    if (!window.workApi.importExternal) return Promise.resolve({ ok: false, error: 'Not supported' });
    return window.workApi.importExternal(raw).then((r) => {
      const today = new Date();
      const y = today.getFullYear();
      const m = String(today.getMonth() + 1).padStart(2, '0');
      const d = String(today.getDate()).padStart(2, '0');
      const day = `${y}-${m}-${d}`;
      this.loadDay(day);
      this.refreshDays();
      this.loadPending();
      return r;
    }).catch((err) => {
      console.error('[ipc] importExternal failed', err);
      throw err;
    });
  }

  searchJiraIssues(term: string) {
    if (!window.workApi.jiraSearchIssues) {
      return Promise.resolve({ ok: false, items: [] as JiraIssueSuggestion[], error: 'Jira søgning er ikke tilgængelig.' });
    }
    return window.workApi.jiraSearchIssues(term)
      .then((resp) => ({ ok: !!resp?.ok, items: resp?.items ?? [], error: resp?.error }))
      .catch((err) => {
        console.error('[ipc] searchJiraIssues failed', err);
        return { ok: false, items: [] as JiraIssueSuggestion[], error: 'Jira søgning fejlede.' };
      });
  }

  logWorkToJira(day: string): Promise<JiraWorklogResult> {
    if (!window.workApi.jiraLogWorklog) {
      return Promise.resolve({ ok: false, error: 'Jira worklog er ikke tilgængelig.' });
    }
    return window.workApi.jiraLogWorklog(day)
      .catch((err) => {
        console.error('[ipc] logWorkToJira failed', err);
        return { ok: false, error: 'Jira worklog fejlede.' } as JiraWorklogResult;
      });
  }

  verifyJiraIdentity(connection?: JiraConnection): Promise<JiraIdentityResult> {
    if (!window.workApi.jiraVerifyIdentity) {
      return Promise.resolve({ ok: false, error: 'Jira verifikation er ikke tilgængelig.' });
    }
    return window.workApi.jiraVerifyIdentity(connection ? { connection } : {})
      .then((resp) => ({
        ok: !!resp?.ok,
        accountId: resp?.accountId,
        displayName: resp?.displayName,
        emailAddress: resp?.emailAddress,
        error: resp?.error
      }))
      .catch((err) => {
        console.error('[ipc] verifyJiraIdentity failed', err);
        return { ok: false, error: 'Jira verifikation fejlede.' };
      });
  }

  loginJiraViaBrowser(baseUrl: string): Promise<JiraBrowserLoginResult> {
    if (!window.workApi.jiraBrowserLogin) {
      return Promise.resolve({ ok: false, error: 'Jira browser-login er ikke tilgængelig.' });
    }
    return window.workApi.jiraBrowserLogin(baseUrl)
      .catch((err) => {
        console.error('[ipc] loginJiraViaBrowser failed', err);
        return { ok: false, error: 'Jira browser-login fejlede.' };
      });
  }

  unsetAfstemtWithJiraCleanup(day: string): Promise<JiraUnsetAfstemtResult> {
    if (!window.workApi.jiraUnsetAfstemt) {
      return Promise.resolve({ ok: false, day, exported: true, error: 'Jira afstem-oprydning er ikke tilgængelig.' });
    }
    return window.workApi.jiraUnsetAfstemt(day)
      .then((resp) => {
        const ok = !!resp?.ok;
        const exported = !!resp?.exported;
        const targetDay = String(resp?.day ?? day);
        const m = new Map(this.dayExported());
        m.set(targetDay, exported);
        this.dayExported.set(m);
        this.refreshDays();
        return {
          ok,
          day: targetDay,
          exported,
          removed: Number(resp?.removed ?? 0),
          total: Number(resp?.total ?? 0),
          error: resp?.error
        };
      })
      .catch((err) => {
        console.error('[ipc] unsetAfstemtWithJiraCleanup failed', err);
        return { ok: false, day, exported: true, error: 'Kunne ikke fjerne Jira worklogs.' };
      });
  }

  getJiraLoggedWorklogPreview(day: string): Promise<{ ok: boolean; items: JiraLoggedWorklogPreview[]; error?: string }> {
    if (!window.workApi.jiraGetLoggedWorklogs) {
      return Promise.resolve({ ok: false, items: [], error: 'Jira worklog preview er ikke tilgængelig.' });
    }
    return window.workApi.jiraGetLoggedWorklogs(day)
      .then((resp) => ({
        ok: !!resp?.ok,
        items: (resp?.items ?? []).map((row) => ({
          key: String(row?.key ?? '').trim().toUpperCase(),
          worklogId: String(row?.worklogId ?? '').trim(),
          summary: typeof row?.summary === 'string' ? row.summary : '',
          seconds: Number(row?.seconds ?? 0),
          started: typeof row?.started === 'string' ? row.started : undefined,
          logged_at: typeof row?.logged_at === 'string' ? row.logged_at : undefined
        })),
        error: resp?.error
      }))
      .catch((err) => {
        console.error('[ipc] getJiraLoggedWorklogPreview failed', err);
        return { ok: false, items: [] as JiraLoggedWorklogPreview[], error: 'Kunne ikke hente Jira worklog preview.' };
      });
  }
}
