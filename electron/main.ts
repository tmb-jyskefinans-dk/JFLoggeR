// electron/main.ts
import { app, autoUpdater, BrowserWindow, ipcMain, Menu, Notification, Tray, nativeImage, screen, net, session, powerMonitor, type IpcMainInvokeEvent, type MenuItemConstructorOptions } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

// Lightweight structured logging to file + console. Rotates by day (new file per day).
function ensureLogDir(): string {
  const dir = path.join(app.getPath('userData'), 'logs');
  try { if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true }); } catch { /* ignore */ }
  return dir;
}
function currentLogFile(): string {
  const day = new Date().toISOString().slice(0,10);
  return path.join(ensureLogDir(), `app-${day}.log`);
}
function writeLog(level: string, message: string, meta?: any) {
  try {
    const ts = new Date().toISOString();
    const line = JSON.stringify({ ts, level, message, meta: meta ?? null });
    // Console echo (condensed)
    const prefix = `[${level}]`;
    if (level === 'error') console.error(prefix, message, meta ?? '');
    else if (level === 'warn') console.warn(prefix, message, meta ?? '');
    else console.log(prefix, message, meta ?? '');
    fs.appendFile(currentLogFile(), line + '\n', () => {/* ignore errors */});
  } catch (e) { /* last-chance; avoid throwing in logger */ }
}

type JiraHttpResponse = { status: number; ok: boolean; text: string; json: () => Promise<unknown> };

// Chromium's network stack verifies TLS against the Windows certificate store and honours the system proxy.
async function jiraRequest(
  connection: JiraConnection,
  method: 'GET' | 'POST' | 'DELETE',
  url: string,
  body?: unknown
): Promise<JiraHttpResponse> {
  const headers: Record<string, string> = { ...jiraAuthHeaders(connection) };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const init = {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    // Never follow redirects with credentials attached.
    redirect: 'error' as const
  };
  // Authenticates with the captured session cookie, held in an isolated per-connection session.
  const res = await (await jiraCookieRequestSession(connection)).fetch(url, { ...init, credentials: 'include' });
  const bodyText = await res.text();
  return {
    status: res.status,
    ok: res.ok,
    text: bodyText,
    json: async () => bodyText ? JSON.parse(bodyText) : {}
  };
}

const APP_DIST_DIR = path.join(__dirname, '../../dist/work-logger/browser');

/** Dev server is only honoured for unpackaged builds so an env var cannot point the installed app at remote content. */
function devServerUrl(): string | null {
  const url = process.env['VITE_DEV_SERVER_URL'];
  return !app.isPackaged && url ? url : null;
}

function isAppUrl(url: string): boolean {
  if (!url) return false;
  const dev = devServerUrl();
  if (dev && url.startsWith(dev)) return true;
  return url.startsWith(pathToFileURL(APP_DIST_DIR).href);
}

// Every IPC call must come from the app's own page; blocks any injected or navigated-to content from using the bridge.
const registerIpcHandler = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel: string, listener: (event: IpcMainInvokeEvent, ...args: any[]) => unknown) =>
  registerIpcHandler(channel, (event, ...args) => {
    if (!isAppUrl(event.senderFrame?.url ?? '')) {
      writeLog('warn', 'Blocked IPC from untrusted sender', { channel, url: event.senderFrame?.url });
      throw new Error('Untrusted IPC sender');
    }
    return listener(event, ...args);
  });

app.on('web-contents-created', (_e, contents) => {
  // The Jira login window must follow redirects through Atlassian and the user's identity provider.
  const isJiraLogin = isJiraLoginContents(contents);
  contents.setWindowOpenHandler(({ url }) => {
    if (isJiraLogin && isAllowedJiraLoginUrl(url)) contents.loadURL(url).catch(() => { /* ignore */ });
    return { action: 'deny' };
  });
  const blockForeignNavigation = (event: Electron.Event, url: string) => {
    if (isJiraLogin ? !isAllowedJiraLoginUrl(url) : !isAppUrl(url)) event.preventDefault();
  };
  contents.on('will-navigate', blockForeignNavigation);
  contents.on('will-redirect', blockForeignNavigation);
  contents.on('will-attach-webview', (event) => event.preventDefault());
});

let fatalShutdownInProgress = false;

function handleFatalProcessError(kind: 'uncaughtException' | 'unhandledRejection', error: unknown) {
  const err = error as { message?: string; stack?: string };
  writeLog(kind, err?.message || String(error), {
    stack: err?.stack,
    reason: kind === 'unhandledRejection' ? error : undefined
  });

  // Prevent duplicate shutdown attempts when multiple fatal errors arrive.
  if (fatalShutdownInProgress) return;
  fatalShutdownInProgress = true;

  try { win?.webContents.send('app:fatal-error', { kind, message: err?.message || String(error) }); } catch { }

  if (!app.isPackaged) {
    // Keep development sessions alive for faster debugging after logging the failure.
    fatalShutdownInProgress = false;
    return;
  }

  setTimeout(() => {
    try { app.exit(1); } catch { }
  }, 1500);

  try { app.quit(); } catch { }
}

// Capture process-level failures early
process.on('uncaughtException', (err) => {
  handleFatalProcessError('uncaughtException', err);
});
process.on('unhandledRejection', (reason: unknown) => {
  handleFatalProcessError('unhandledRejection', reason);
});

import {
  initDb,
  getDayEntries,
  saveEntries,
  getSummary,
  getDays,
  getDistinctRecent,
  getDistinctRecentToday,
  getSettings,
  saveSettings,
  deleteEntry,
  importExternalLines,
  getJiraLoggedWorklogs,
  setJiraLoggedWorklogs,
  clearJiraLoggedWorklogs,
  getAllEntries,
  updateWindowState
} from './db';
import { computeFlexBalance } from './flex';
import {
  WindowMode,
  PointerDragKind,
  Rect,
  Size,
  COMPACT_SIZE,
  IDLE_SIZE,
  EXPANDED_WIDTH,
  EXPANDED_DEFAULT_HEIGHT,
  EXPANDED_MIN_HEIGHT,
  DEFAULT_DETACHED_SIZE,
  isDockedMode,
  computeDockedBounds,
  dockRatioFromBounds,
  clampDockedX,
  clampToWorkArea,
  shouldSnapToDock,
  shouldDetachFromDrag,
  detachedBoundsAtCursor,
  isUsableRect,
  resizeFromDrag
} from './island';
import { computeStaleSlot } from './stale';
import { setExternalLogged, getExternalLogged } from './db';
import { azureAuth } from './auth';
import { isAllowedJiraLoginUrl, isJiraLoginContents, jiraCookieRequestSession, loginJiraViaBrowser } from './jira-browser-auth';

import {
  nextQuarter,
  previousSlotStart,
  tickBoundary,
  isWorkdayEnabled,
  slotKey,
  daySlots,
  toLocalDateYMD,
  getSlotMinutes,
  shouldPromptForFinishedSlot
} from './time';
import { hmToMinute, minuteToHm, uncoveredRanges } from './coverage';
import { JiraApiIssue, mapAndRankJiraIssues } from './jira-search';
import {
  JiraConnection,
  buildJiraMyselfUrl,
  buildJiraSearchUrl,
  buildJiraWorklogBody,
  buildJiraWorklogUrl,
  describeJiraHttpError,
  escapeJqlString,
  jiraAuthHeaders,
  jiraConnectionMissingConfig,
  jiraProjectJql,
  jiraUserIdFromMyself,
  normalizeJiraConnection,
  resolveJiraConnection
} from './jira-client';
import { startAutoUpdate, type UpdateStatus } from './auto-update';

// Handle Squirrel.Windows install/update events early so shortcuts get created.
// electron-squirrel-startup returns true if we are running a Squirrel event (install, update, uninstall)
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  if (require('electron-squirrel-startup')) {
    app.quit();
  }
} catch { /* ignore if module missing in dev */ }

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
const pending: Set<string> = new Set(); // slot keys 'YYYY-MM-DDTHH:MM'
let tickerHandle: NodeJS.Timeout | null = null; // current scheduled tick timeout
let staleCheckHandle: NodeJS.Timeout | null = null;
let lastStaleNotifiedKey: string | null = null;
let lastEntryEndTime: Date | null = null; // for stale detection heuristics
const jiraMyselfCache = new Map<string, { accountId?: string; displayName?: string; emailAddress?: string }>();
let windowMode: WindowMode = 'compact';
let expandedHeight = EXPANDED_DEFAULT_HEIGHT;
let lastProgrammaticBoundsAt = 0;
let restoreBoundsBeforeMaximize: Rect | null = null;
let pointerDrag: { kind: PointerDragKind; cursor: { x: number; y: number }; bounds: Rect; moved: boolean } | null = null;
let snapHintActive = false;
let dockCenterRatio = 0.5;
let compactIdle = true;
let updateStatus: UpdateStatus = { state: 'idle' };
// Held so the click handler survives garbage collection while the notification is shown.
let activeNotification: Notification | null = null;

type JiraMyselfResponse = {
  accountId?: unknown;
  key?: unknown;
  name?: unknown;
  displayName?: unknown;
  emailAddress?: unknown;
};

type JiraResolvedIdentity = {
  accountId?: string;
  displayName?: string;
  emailAddress?: string;
};

function jiraIdentityCacheKey(c: JiraConnection): string {
  return [c.base_url, c.token].join('|');
}

async function resolveJiraIdentity(connection: JiraConnection): Promise<JiraResolvedIdentity | undefined> {
  if (jiraConnectionMissingConfig(connection)) return undefined;
  const cacheKey = jiraIdentityCacheKey(connection);
  const cached = jiraMyselfCache.get(cacheKey);
  if (cached) return { ...cached };

  try {
    const res = await jiraRequest(connection, 'GET', buildJiraMyselfUrl(connection));
    if (!res.ok) {
      jiraMyselfCache.set(cacheKey, {});
      return undefined;
    }

    const data = await res.json() as JiraMyselfResponse;
    const accountId = jiraUserIdFromMyself(data);
    const displayName = String(data.displayName ?? '').trim() || undefined;
    const emailAddress = String(data.emailAddress ?? '').trim() || undefined;
    jiraMyselfCache.set(cacheKey, { accountId, displayName, emailAddress });
    return { accountId, displayName, emailAddress };
  } catch {
    jiraMyselfCache.set(cacheKey, {});
    return undefined;
  }
}

function getActiveJiraConnection(): JiraConnection | undefined {
  const settings = getSettings();
  return resolveJiraConnection(settings.jira_connections, settings.jira_active_connection_id);
}

// Centralized helper to add a slot key to the pending set and notify renderer.
// Optionally suppress immediate event for bulk operations (caller emits once afterwards).
function enqueuePending(key: string, opts: { silent?: boolean } = {}) {
  if (!key) return;
  if (!pending.has(key)) pending.add(key);
  if (!opts.silent) {
    try { win?.webContents.send('queue:updated'); } catch { }
  }
}

function currentWorkArea(): Rect {
  if (win) return screen.getDisplayMatching(win.getBounds()).workArea;
  return screen.getPrimaryDisplay().workArea;
}

function currentDockArea(): Rect {
  const display = win ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay();
  return { ...display.workArea, y: display.bounds.y, height: display.workArea.y + display.workArea.height - display.bounds.y };
}

function setBoundsProgrammatically(bounds: Rect) {
  if (!win) return;
  lastProgrammaticBoundsAt = Date.now();
  win.setBounds(bounds);
}

function dockedSize(mode: WindowMode): Size {
  return mode === 'expanded' ? { width: EXPANDED_WIDTH, height: expandedHeight } : (compactIdle ? IDLE_SIZE : COMPACT_SIZE);
}

function dockedBounds(mode: WindowMode): Rect {
  return computeDockedBounds(currentDockArea(), dockedSize(mode), dockCenterRatio);
}

function resolveDetachedBounds(workArea: Rect): Rect {
  const saved = getSettings().detached_bounds;
  if (isUsableRect(saved)) return clampToWorkArea(saved, screen.getDisplayMatching(saved).workArea);
  const width = Math.min(DEFAULT_DETACHED_SIZE.width, workArea.width);
  const height = Math.min(DEFAULT_DETACHED_SIZE.height, workArea.height);
  return {
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: Math.round(workArea.y + (workArea.height - height) / 2),
    width,
    height
  };
}

function persistDetachedBounds() {
  if (!win || windowMode !== 'detached' || restoreBoundsBeforeMaximize) return;
  try { updateWindowState({ detached_bounds: win.getBounds() }); } catch (e) { console.warn('[main] persist bounds failed', e); }
}

function sendMaximizeState() {
  try { win?.webContents.send('window:maximize-state', { maximized: !!restoreBoundsBeforeMaximize }); } catch { }
}

function setSnapHint(active: boolean) {
  if (snapHintActive === active) return;
  snapHintActive = active;
  try { win?.webContents.send('island:snap-hint', { active }); } catch { }
}

function applyWindowMode(mode: WindowMode, opts: { focus?: boolean; bounds?: Rect } = {}) {
  if (!win) return;
  const prev = windowMode;
  windowMode = mode;
  setSnapHint(false);
  if (isDockedMode(mode)) {
    if (restoreBoundsBeforeMaximize) { restoreBoundsBeforeMaximize = null; sendMaximizeState(); }
    win.setSkipTaskbar(true);
    win.setAlwaysOnTop(true, 'floating');
    setBoundsProgrammatically(dockedBounds(mode));
  } else {
    win.setAlwaysOnTop(false);
    win.setSkipTaskbar(false);
    setBoundsProgrammatically(opts.bounds ?? resolveDetachedBounds(currentWorkArea()));
  }
  if (opts.focus || (mode === 'detached' && prev !== 'detached')) {
    try { if (win.isMinimized()) win.restore(); win.show(); win.focus(); win.webContents.focus(); } catch { }
  }
  if (isDockedMode(prev) !== isDockedMode(mode)) {
    try { updateWindowState({ window_mode: isDockedMode(mode) ? 'docked' : 'detached' }); } catch { }
  }
  try { win.webContents.send('window:mode', { mode }); } catch { }
}

function pulseIsland(kind: 'slot' | 'stale', slot?: string) {
  try { win?.webContents.send('island:pulse', { kind, slot }); } catch { }
}

/**
 * The island is the only reminder channel. A visible detached window stays detached
 * (returns true so the caller opens the log dialog there); a hidden or minimized window
 * is re-docked and shown as the compact island.
 */
function surfaceReminder(): { detached: boolean } {
  if (!win) return { detached: false };
  const visible = win.isVisible() && !win.isMinimized();
  if (windowMode === 'detached' && visible) {
    bringWindowToFront();
    return { detached: true };
  }
  if (!visible) {
    try { if (win.isMinimized()) win.restore(); } catch { }
    if (windowMode !== 'compact') applyWindowMode('compact');
    try { win.showInactive(); } catch { }
  }
  return { detached: false };
}

function bringWindowToFront() {
  if (!win) return;
  try { if (win.isMinimized()) win.restore(); } catch { }
  try { win.show(); win.focus(); } catch { }
  // Docked island is permanently on top; only flash top-most for the detached window.
  if (windowMode === 'detached') {
    try {
      win.setAlwaysOnTop(true);
      win.focus();
      setTimeout(() => { try { if (windowMode === 'detached') win?.setAlwaysOnTop(false); } catch { } }, 400);
    } catch { }
  }
}

function notifyUser(title: string, body: string, onClick?: () => void) {
  try {
    // Tray balloons show as Windows toasts without the Start Menu shortcut that Notification needs to
    // match the app's AppUserModelID.
    if (process.platform === 'win32' && tray && !tray.isDestroyed()) {
      tray.removeAllListeners('balloon-click');
      if (onClick) tray.once('balloon-click', onClick);
      tray.displayBalloon({ title, content: body, iconType: 'info' });
      return;
    }
    if (!Notification.isSupported()) return;
    activeNotification = new Notification({ title, body });
    if (onClick) activeNotification.on('click', onClick);
    activeNotification.show();
  } catch (e) {
    writeLog('warn', 'Notification failed', { message: String(e) });
  }
}

function restartToUpdate(): boolean {
  if (updateStatus.state !== 'ready') return false;
  writeLog('info', 'Restarting to install update', { version: updateStatus.version });
  // Defer so an IPC reply can reach the renderer before the app quits.
  setImmediate(() => {
    try { autoUpdater.quitAndInstall(); } catch (e) { writeLog('error', 'quitAndInstall failed', { message: String(e) }); }
  });
  return true;
}

function handleUpdateStatus(status: UpdateStatus) {
  updateStatus = status;
  try { win?.webContents.send('update:status', status); } catch { }
  refreshTrayMenu();
  if (status.state === 'downloading') {
    notifyUser('Ny version af JF LoggR', 'Opdateringen hentes nu og installeres ved næste genstart.');
  } else if (status.state === 'ready') {
    const what = status.version ? `Version ${status.version}` : 'Den nye version';
    notifyUser('Opdatering klar', `${what} er hentet og installeres ved næste genstart. Klik her for at genstarte nu.`, restartToUpdate);
  }
}

function buildTrayMenu(): Menu {
  const updateItems: MenuItemConstructorOptions[] = updateStatus.state === 'ready'
    ? [{ label: 'Genstart og installér opdatering', click: () => { restartToUpdate(); } }, { type: 'separator' }]
    : [];
  return Menu.buildFromTemplate([
    ...updateItems,
    {
      label: 'Vis / Skjul',
      click: () => {
        if (!win) return;
        try {
          if (win.isVisible()) {
            win.hide();
          } else {
            win.show();
            win.focus();
          }
        } catch { }
      }
    },
    {
      label: 'Skift mellem ø og fuld visning',
      click: () => {
        if (!win) return;
        applyWindowMode(windowMode === 'detached' ? 'compact' : 'detached', { focus: true });
      }
    },
    {
      label: 'Log nu',
      click: () => {
        if (!win) return;
        bringWindowToFront();
        // Open prompt for the slot that just finished (previous slot) so user can log immediately.
        const prev = previousSlotStart(new Date());
        const key = slotKey(prev);
        // Emit both prompt (for selection logic) and a manual dialog open event that bypasses handledPromptSlot gating.
        win?.webContents.send('prompt:open', { slot: key, source: 'tray' });
        win?.webContents.send('dialog:open-log', { slot: key, source: 'tray' });
      }
    },
    {
      label: 'Log alle ventende',
      click: () => {
        if (!win) return;
        bringWindowToFront();
        // Only open bulk dialog if there are pending slots
        if (pending.size > 0) {
          win?.webContents.send('dialog:open-log-all');
        } else {
          console.log('[main] bulk log requested but no pending slots');
        }
      }
    },
    {
      label: 'Gå til i dag',
      click: () => {
        if (!win) return;
        if (windowMode !== 'detached') applyWindowMode('detached', { focus: true });
        else bringWindowToFront();
        // Send explicit navigate event for today summary view
        const today = toLocalDateYMD(new Date());
        win?.webContents.send('navigate:today', { day: today });
      }
    },
    { type: 'separator' },
    {
      label: 'Afslut',
      click: () => { try { app.quit(); } catch { } }
    }
  ]);
}

function refreshTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  try { tray.setContextMenu(buildTrayMenu()); } catch (e) { console.error('[main] tray menu update failed', e); }
}

function redockAfterDisplayChange() {
  if (!win) return;
  if (isDockedMode(windowMode)) { applyWindowMode(windowMode); return; }
  const b = win.getBounds();
  setBoundsProgrammatically(clampToWorkArea(b, screen.getDisplayMatching(b).workArea));
}

function createWindow() {
  const settings = getSettings();
  windowMode = settings.window_mode === 'detached' ? 'detached' : 'compact';
  dockCenterRatio = Number.isFinite(settings.dock_center_ratio) ? Number(settings.dock_center_ratio) : 0.5;
  const primaryWorkArea = screen.getPrimaryDisplay().workArea;
  const docked = isDockedMode(windowMode);
  const initialBounds = docked
    ? dockedBounds('compact')
    : resolveDetachedBounds(primaryWorkArea);
  win = new BrowserWindow({
    ...initialBounds,
    show: false,
    frame: false, // frameless so we can draw custom title bar + window controls
    titleBarStyle: 'hidden', // hide native title bar (macOS shows traffic lights inset if frame true)
    title: 'JF LoggR',
    // Transparent so the island pill and rounded detached shell can float over the desktop.
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    // Transparent windows resize unreliably on Windows; renderer provides custom resize grips.
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: docked,
    skipTaskbar: docked,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      // Ensure timers (interval ticker, stale checks) continue firing with accurate cadence
      // even when window is unfocused or minimized. This prevents delayed queue updates.
      backgroundThrottling: false
    }
  });

  // Update to new branded AppUserModelID (must match package.json build.appId for taskbar grouping)
  app.setAppUserModelId('com.jyskefinans.jfloggr');

  const devUrl = devServerUrl();
  if (devUrl) {
    win.loadURL(devUrl);
    // DevTools draws a size overlay on every island resize, so only open it on request.
    if (process.env['ELECTRON_DEVTOOLS'] === '1') win.webContents.openDevTools({ mode: 'detach' });
  } else {
    win.loadFile(path.join(APP_DIST_DIR, 'index.html'));
  }
  if (!app.isPackaged) {
    win.webContents.on('before-input-event', (_e, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') win?.webContents.toggleDevTools();
    });
  }

  if (docked) win.setAlwaysOnTop(true, 'floating');
  win.on('ready-to-show', () => win?.show());
  win.webContents.on('did-finish-load', () => {
    try { win?.webContents.send('window:mode', { mode: windowMode }); } catch { }
  });

  const isUserBoundsChange = () =>
    windowMode === 'detached' && !pointerDrag && Date.now() - lastProgrammaticBoundsAt > 400;
  win.on('move', () => {
    if (!win || !isUserBoundsChange() || restoreBoundsBeforeMaximize) return;
    setSnapHint(shouldSnapToDock(win.getBounds(), currentWorkArea()));
  });
  win.on('moved', () => {
    if (!isUserBoundsChange()) return;
    if (snapHintActive) { applyWindowMode('compact'); return; }
    if (restoreBoundsBeforeMaximize) { restoreBoundsBeforeMaximize = null; sendMaximizeState(); }
    persistDetachedBounds();
  });
  win.on('resized', () => { if (isUserBoundsChange()) persistDetachedBounds(); });
}

function updateTrayTooltip() {
  try {
    if (!tray) return;
    const today = toLocalDateYMD(new Date());
    const summary = getSummary(today) as any[];
    const top = summary.slice(0, 3).map(s => `${s.category}: ${s.minutes}m`).join(' | ');
    const total = summary.reduce((a, s) => a + s.minutes, 0);
    tray.setToolTip(top ? `${today} • ${top} • Total: ${total}m` : `${today} • Ingen registreringer endnu`);
  } catch (e) { console.error('[main] updateTrayTooltip failed', e); }
}

function remindForSlot(key: string, kind: 'slot' | 'stale') {
  if (!win) return;
  const { detached } = surfaceReminder();
  if (detached) {
    // Dialog opens even if this slot was handled before; the renderer focuses its Submit button.
    win.webContents.send('prompt:open', { slot: key, source: 'interval' });
    win.webContents.send('dialog:open-log', { slot: key, source: 'interval' });
    return;
  }
  pulseIsland(kind, key);
  if (kind === 'slot') win.webContents.send('prompt:open', { slot: key, source: 'island' });
}

function scheduleTicker() {
  if (tickerHandle) { try { clearTimeout(tickerHandle); } catch { } tickerHandle = null; }
  let scheduled = nextQuarter(new Date());
  const tick = () => {
    const boundary = tickBoundary(scheduled); // Start of the NEW slot
    const prevStart = previousSlotStart(boundary); // Slot that just finished
    // Rebuild from today's entries instead of adding one slot, so boundaries missed by a late tick
    // (sleep, clock change) are caught up and yesterday's keys are dropped after midnight.
    rebuildBacklogForToday({ includeFuture: false, now: boundary });
    const key = slotKey(prevStart);
    if (shouldPromptForFinishedSlot(boundary, prevStart) && pending.has(key)) {
      try { console.log('[main] tick boundary', { boundary: boundary.toISOString(), prevStart: key, pending: pending.size }); } catch { }
      remindForSlot(key, 'slot');
    }
    scheduled = nextQuarter(boundary);
    tickerHandle = setTimeout(tick, Math.max(0, scheduled.getTime() - Date.now()));
  };
  tickerHandle = setTimeout(tick, Math.max(0, scheduled.getTime() - Date.now()));
}

/** Timers are suspended during sleep/lock, so slots that ended meanwhile must be queued on wake. */
function resyncPendingAfterWake(reason: string) {
  try { console.log('[main] resync pending after', reason); } catch { }
  rebuildBacklogForToday({ includeFuture: false });
  scheduleTicker();
}

function restartTickerIfWorkdayNow() {
  const now = new Date();
  if (isWorkdayEnabled(now)) scheduleTicker();
}

function scheduleStaleCheck() {
  if (staleCheckHandle) { try { clearInterval(staleCheckHandle); } catch { } }
  staleCheckHandle = setInterval(() => {
    try {
      const result = computeStaleSlot(Array.from(pending), new Date(), getSettings(), getSlotMinutes());
      if (result && result.key !== lastStaleNotifiedKey) {
        lastStaleNotifiedKey = result.key;
        remindForSlot(result.key, 'stale');
      }
    } catch {/* ignore */ }
  }, 60000);
}

/** True when the whole slot is logged; partial leftovers (e.g. from an older slot length) keep it pending. */
function isSlotCoveredByEntries(slotStart: Date, entries: Array<{ start: string; end: string }>): boolean {
  const slotStartMinutes = slotStart.getHours() * 60 + slotStart.getMinutes();
  return uncoveredRanges(slotStartMinutes, slotStartMinutes + getSlotMinutes(), entries).length === 0;
}

function rebuildBacklogForToday({ includeFuture = false, now = new Date() }: { includeFuture?: boolean; now?: Date } = {}) {
  // Build backlog only for finished unlogged slots.
  const day = toLocalDateYMD(now);
  const dayEntries = getDayEntries(day) as Array<{ start: string; end: string }>;
  pending.clear();
  const slots = daySlots(now); // already filtered by workday
  if (!slots.length) {
    // Non-workday: notify renderer of empty queue
    win?.webContents.send('queue:updated');
    return;
  }
  for (const slot of slots) {
    // Only add to pending if the slot's END time is in the past
    const slotEnd = new Date(slot.getTime() + getSlotMinutes() * 60000);
    if (!includeFuture && slotEnd.getTime() > now.getTime()) break; // stop at first slot that hasn't ended
    const key = slotKey(slot);
    if (!isSlotCoveredByEntries(slot, dayEntries)) enqueuePending(key, { silent: true });
  }
  // Single emit after bulk rebuild
  try { win?.webContents.send('queue:updated'); } catch { }
}

// Rebuild pending queue when settings change. By default only future (>= now) slots are queued
// to avoid flooding the user with historical prompts after a granularity change.
function rebuildPendingAfterSettingsChange({ includeFuture = false }: { includeFuture?: boolean } = {}) {
  const now = new Date();
  const day = toLocalDateYMD(now);
  const dayEntries = getDayEntries(day) as Array<{ start: string; end: string }>;
  pending.clear();
  const slots = daySlots(now);
  if (!slots.length) {
    win?.webContents.send('queue:updated');
    return;
  }
  for (const slot of slots) {
    // Only add to pending if the slot's END time is in the past
    const slotEnd = new Date(slot.getTime() + getSlotMinutes() * 60000);
    const key = slotKey(slot);
    if (isSlotCoveredByEntries(slot, dayEntries)) continue; // already logged by an interval covering this slot
    if (!includeFuture && slotEnd.getTime() > now.getTime()) break; // stop at first slot that hasn't ended
    enqueuePending(key, { silent: true });
  }
  try { win?.webContents.send('queue:updated'); } catch { }
}

function logIpcFailure(channel: string, err: unknown) {
  const error = err as { message?: string; stack?: string };
  writeLog('error', `IPC handler failed: ${channel}`, {
    message: error?.message ?? String(err),
    stack: error?.stack
  });
}

// IPC handlers
console.log('[main] registering IPC handlers...');
ipcMain.handle('db:get-day', (_e, day: string) => {
  try {
    return getDayEntries(day);
  } catch (e) {
    logIpcFailure('db:get-day', e);
    throw e;
  }
});
ipcMain.handle('db:get-days', () => {
  try {
    return getDays();
  } catch (e) {
    logIpcFailure('db:get-days', e);
    throw e;
  }
});
ipcMain.handle('db:get-external-logged', (_e, day: string) => ({ day, exported: getExternalLogged(day) }));
ipcMain.handle('db:set-external-logged', (_e, day: string, exported: boolean) => setExternalLogged(day, exported));
ipcMain.handle('db:save-entries', (_e, entries: any[]) => {
  try {
    return saveEntries(entries);
  } catch (e) {
    logIpcFailure('db:save-entries', e);
    throw e;
  }
});
ipcMain.handle('db:import-external', (_e, raw: string) => {
  try {
    const result = importExternalLines(String(raw ?? ''));
    // After import refresh pending/backlog since newly added slots should not remain pending.
    rebuildBacklogForToday({ includeFuture: false });
    return { ok: true, ...result };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
});
ipcMain.handle('db:get-summary', (_e, day: string) => {
  try {
    return getSummary(day);
  } catch (e) {
    logIpcFailure('db:get-summary', e);
    throw e;
  }
});
ipcMain.handle('stats:flex-balance', () => {
  try {
    const settings = getSettings();
    if (!settings.flex_enabled) return { enabled: false };
    const now = new Date();
    const balance = computeFlexBalance(getAllEntries(), settings, {
      today: toLocalDateYMD(now),
      nowMinutes: now.getHours() * 60 + now.getMinutes(),
      fromDay: settings.flex_start_date || undefined,
      excludeFlexCategory: settings.flex_exclude_andet !== false
    });
    return { enabled: true, ...balance };
  } catch (e) {
    logIpcFailure('stats:flex-balance', e);
    return { enabled: false };
  }
});
ipcMain.handle('db:get-recent', (_e, limit?: number) =>
  getDistinctRecent(limit ?? 20)
);
ipcMain.handle('db:get-recent-today', (_e, limit?: number) =>
  getDistinctRecentToday(limit ?? 20)
);
// Settings handlers (missing previously)
ipcMain.handle('db:get-settings', () => { const s = getSettings(); return s; });
ipcMain.handle('db:save-settings', (_e, s) => {
  const before = getSettings();
  saveSettings(s);
  const after = getSettings();
  // Recalculate backlog for already elapsed slots only; future slots will be added by the ticker.
  rebuildPendingAfterSettingsChange({ includeFuture: false });
  // If today was previously disabled and is now enabled, restart ticker
  const now = new Date();
  const wasEnabled = (before.weekdays_mask & (1 << now.getDay())) !== 0;
  const isEnabled = (after.weekdays_mask & (1 << now.getDay())) !== 0;
  // When enabling mid-workday we now WAIT until next boundary (end of current slot) instead of immediate catch-up.
  restartTickerIfWorkdayNow();
  // Apply auto-start setting (Windows/macOS)
  try { app.setLoginItemSettings({ openAtLogin: !!after.auto_start_on_login }); } catch { }
  return { ok: true, settings: after };
});

ipcMain.handle('update:get-status', () => updateStatus);
ipcMain.handle('update:restart', () => ({ ok: restartToUpdate() }));

ipcMain.handle('app:get-version', () => {
  if (app.isPackaged) return app.getVersion();
  // Unpackaged runs launch electron/.dist/main.js directly, so app.getVersion() reports Electron's own version.
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8'));
    return typeof pkg?.version === 'string' ? pkg.version : app.getVersion();
  } catch {
    return app.getVersion();
  }
});
ipcMain.handle('auth:get-status', () => azureAuth.getStatus());
ipcMain.handle('auth:signin', async () => {
  const result = await azureAuth.signInInteractive();
  if (!result.ok) {
    writeLog('warn', 'Azure sign-in failed', { error: result.error });
  }
  return result;
});
ipcMain.handle('auth:signout', async () => {
  const result = await azureAuth.signOut();
  writeLog('info', 'Azure sign-out completed');
  return result;
});

ipcMain.handle('jira:search-issues', async (_e, payload: { term?: string }) => {
  try {
    const term = String(payload?.term ?? '').trim().slice(0, 100);
    if (term.length < 2) return { ok: true, items: [] };

    const connection = getActiveJiraConnection();
    const missing = jiraConnectionMissingConfig(connection);
    if (missing || !connection) return { ok: false, error: missing ?? 'Jira er ikke konfigureret.' };
    const projectJql = jiraProjectJql(connection);
    if (!projectJql) {
      return { ok: false, error: `Jira project key mangler for "${connection.name}".` };
    }
    const clauses = [`summary ~ "${escapeJqlString(term)}*"`];
    if (/^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(term)) {
      clauses.unshift(`key = "${term.toUpperCase()}"`);
    }
    const jql = `${projectJql} AND (${clauses.join(' OR ')}) ORDER BY created DESC`;
    const url = buildJiraSearchUrl(connection, jql, ['key', 'summary', 'issuetype', 'assignee', 'reporter', 'customfield_10060'], 10);
    const res = await jiraRequest(connection, 'GET', url);

    if (!res.ok) {
      const expired = res.status === 401;
      return { ok: false, error: expired ? 'Jira browser-session er udløbet. Log ind igen via browser under Indstillinger.' : `Jira opslag fejlede (${res.status}).` };
    }

    const data = await res.json() as { issues?: JiraApiIssue[] };
    const currentAccountId = (await resolveJiraIdentity(connection))?.accountId;
    const items = mapAndRankJiraIssues(data.issues ?? [], term, currentAccountId);

    return { ok: true, items };
  } catch (e) {
    console.log('Jira search failed', e);
    logIpcFailure('jira:search-issues', e);
    return { ok: false, error: 'Jira opslag fejlede.' };
  }
});

ipcMain.handle('jira:verify-identity', async (_e, payload?: { connection?: unknown }) => {
  try {
    // Settings UI may verify unsaved connection drafts.
    const connection = payload?.connection !== undefined
      ? normalizeJiraConnection(payload.connection) ?? undefined
      : getActiveJiraConnection();
    const missing = jiraConnectionMissingConfig(connection);
    if (missing || !connection) {
      return { ok: false, error: missing ?? 'Jira er ikke konfigureret.' };
    }

    const identity = await resolveJiraIdentity(connection);
    if (!identity?.accountId) {
      return { ok: false, error: `Login kunne ikke verificeres mod Jira /myself (${connection.name}). Sessionen kan være udløbet - log ind igen via browser.` };
    }

    return {
      ok: true,
      accountId: identity.accountId,
      displayName: identity.displayName,
      emailAddress: identity.emailAddress
    };
  } catch (e) {
    logIpcFailure('jira:verify-identity', e);
    return { ok: false, error: 'Jira verifikation fejlede.' };
  }
});

ipcMain.handle('jira:browser-login', async (_e, payload?: { base_url?: unknown }) => {
  try {
    const result = await loginJiraViaBrowser(payload?.base_url, win);
    if (result.ok) writeLog('info', 'Jira browser login completed', { expiresAt: result.expiresAt });
    return result;
  } catch (e) {
    logIpcFailure('jira:browser-login', e);
    return { ok: false, error: 'Jira-login fejlede.' };
  }
});

ipcMain.handle('jira:log-worklog', async (_e, payload: { day: string }) => {
  try {
    const day = String(payload?.day ?? '').trim();
    if (!day) return { ok: false, error: 'Dag mangler.' };

    const connection = getActiveJiraConnection();
    const missing = jiraConnectionMissingConfig(connection);
    if (missing || !connection) return { ok: false, error: missing ?? 'Jira er ikke konfigureret.' };

    const entries = getDayEntries(day);
    if (!entries.length) return { ok: true, results: [] };

    // Aggregate seconds + earliest start per Jira key
    const aggr = new Map<string, { seconds: number; earliest: string }>();
    for (const entry of entries as Array<{ day: string; start: string; end: string; description: string; category: string }>) {
      const m = entry.description?.match(/^([A-Z]+-\d+)\s*-\s*/);
      if (!m) continue;
      const key = m[1];
      const [sh, sm] = entry.start.split(':').map(Number);
      const [eh, em] = entry.end.split(':').map(Number);
      const seconds = ((eh * 60 + em) - (sh * 60 + sm)) * 60;
      if (seconds <= 0) continue;
      const existing = aggr.get(key);
      if (existing) {
        existing.seconds += seconds;
        if (entry.start < existing.earliest) existing.earliest = entry.start;
      } else {
        aggr.set(key, { seconds, earliest: entry.start });
      }
    }

    if (!aggr.size) return { ok: true, results: [] };

    const [y, mo, d] = day.split('-').map(Number);
    const results: Array<{ key: string; seconds: number; success: boolean; worklogId?: string; error?: string }> = [];
    const tracked: Array<{ key: string; worklogId: string; seconds: number; started: string; logged_at: string; connection_id: string }> = [];

    for (const [key, { seconds, earliest }] of aggr) {
      try {
        const [hh, mm] = earliest.split(':').map(Number);
        const started = new Date(y, (mo || 1) - 1, d || 1, hh, mm, 0, 0);
        const pad2 = (n: number) => String(n).padStart(2, '0');
        const tz = -started.getTimezoneOffset();
        const tzSign = tz >= 0 ? '+' : '-';
        const tzH = pad2(Math.floor(Math.abs(tz) / 60));
        const tzM = pad2(Math.abs(tz) % 60);
        const startedStr = `${day}T${pad2(hh)}:${pad2(mm)}:00.000${tzSign}${tzH}${tzM}`;
        const res = await jiraRequest(
          connection,
          'POST',
          buildJiraWorklogUrl(connection, key),
          buildJiraWorklogBody(seconds, startedStr, 'Logged via JFLoggeR')
        );
        if (res.ok) {
          const body = await res.json() as { id?: unknown };
          const worklogId = String(body?.id ?? '').trim();
          results.push({ key, seconds, success: true, worklogId: worklogId || undefined });
          if (worklogId) {
            tracked.push({ key, worklogId, seconds, started: startedStr, logged_at: new Date().toISOString(), connection_id: connection.id });
          }
        } else {
          const body = await res.json().catch(() => res.text);
          results.push({ key, seconds, success: false, error: describeJiraHttpError(res.status, body) });
        }
      } catch (e) {
        results.push({ key, seconds, success: false, error: String(e) });
      }
    }

    if (tracked.length) setJiraLoggedWorklogs(day, tracked);
    else clearJiraLoggedWorklogs(day);

    const failed = results.filter(r => !r.success);
    if (failed.length) {
      writeLog('warn', 'Jira worklog failed', { connection: connection.name, failed });
      return { ok: false, results, error: failed.map(r => `${r.key}: ${r.error}`).join(' | ') };
    }
    return { ok: true, results };
  } catch (e) {
    logIpcFailure('jira:log-worklog', e);
    return { ok: false, error: 'Jira worklog fejlede.' };
  }
});

ipcMain.handle('jira:unset-afstemt', async (_e, payload: { day: string }) => {
  try {
    const day = String(payload?.day ?? '').trim();
    if (!day) return { ok: false, day, exported: true, error: 'Dag mangler.' };

    const tracked = getJiraLoggedWorklogs(day);
    if (!tracked.length) {
      const status = setExternalLogged(day, false);
      return { ok: true, ...status, removed: 0, total: 0, results: [] };
    }

    const settings = getSettings();
    const results: Array<{ key: string; worklogId: string; success: boolean; error?: string }> = [];
    const remaining: typeof tracked = [];

    // Worklogs are deleted on the instance they were created on, regardless of the active connection.
    for (const row of tracked) {
      const connection = resolveJiraConnection(settings.jira_connections, row.connection_id);
      const missing = connection
        ? jiraConnectionMissingConfig(connection)
        : 'Jira-forbindelsen, som worklog blev oprettet på, findes ikke længere i indstillinger.';
      if (missing || !connection) {
        remaining.push(row);
        results.push({ key: row.key, worklogId: row.worklogId, success: false, error: missing ?? undefined });
        continue;
      }
      try {
        const res = await jiraRequest(connection, 'DELETE', buildJiraWorklogUrl(connection, row.key, row.worklogId));
        if (res.ok || res.status === 404) {
          results.push({ key: row.key, worklogId: row.worklogId, success: true });
        } else {
          remaining.push(row);
          const body = await res.json().catch(() => res.text);
          results.push({ key: row.key, worklogId: row.worklogId, success: false, error: describeJiraHttpError(res.status, body) });
        }
      } catch (e) {
        remaining.push(row);
        results.push({ key: row.key, worklogId: row.worklogId, success: false, error: String(e) });
      }
    }

    if (remaining.length) {
      setJiraLoggedWorklogs(day, remaining);
      return {
        ok: false,
        day,
        exported: true,
        removed: tracked.length - remaining.length,
        total: tracked.length,
        results,
        error: `Kunne ikke fjerne alle Jira worklogs. ${results.find((r) => !r.success)?.error ?? 'Prøv igen.'}`
      };
    }

    clearJiraLoggedWorklogs(day);
    const status = setExternalLogged(day, false);
    return {
      ok: true,
      ...status,
      removed: tracked.length,
      total: tracked.length,
      results
    };
  } catch (e) {
    logIpcFailure('jira:unset-afstemt', e);
    return { ok: false, exported: true, error: 'Kunne ikke fjerne Jira worklogs.' };
  }
});

ipcMain.handle('jira:get-logged-worklogs', async (_e, payload: { day: string }) => {
  try {
    const day = String(payload?.day ?? '').trim();
    if (!day) return { ok: false, items: [], error: 'Dag mangler.' };

    const tracked = getJiraLoggedWorklogs(day);
    if (!tracked.length) return { ok: true, items: [] };

    // Build key -> task summary map from current day entries.
    const summaryByKey = new Map<string, string>();
    const dayEntries = getDayEntries(day) as Array<{ description: string }>;
    for (const entry of dayEntries) {
      const desc = String(entry?.description ?? '').trim();
      const m = desc.match(/^([A-Z]+-\d+)\s*-\s*(.+)$/);
      if (!m) continue;
      const key = m[1];
      const summary = String(m[2] ?? '').trim();
      if (!summary) continue;
      if (!summaryByKey.has(key)) summaryByKey.set(key, summary);
    }

    const items = tracked.map((row) => ({
      key: row.key,
      worklogId: row.worklogId,
      seconds: row.seconds,
      started: row.started,
      logged_at: row.logged_at,
      summary: summaryByKey.get(row.key) ?? ''
    }));

    return { ok: true, items };
  } catch (e) {
    logIpcFailure('jira:get-logged-worklogs', e);
    return { ok: false, items: [], error: 'Kunne ikke hente Jira worklog preview.' };
  }
});

// Delete single entry and (re)queue slot if it's in the past, allowing user to relog it
ipcMain.handle('db:delete-entry', (_e, day: string, start: string) => {
  try {
    const deleted = (getDayEntries(day) as Array<{ start: string; end: string }>).find(e => e.start === start);
    const removed = deleteEntry(day, start);
    try {
      // Requeue the current-grid slots the deleted entry overlapped, even if it was logged with another slot length.
      const now = new Date();
      if (deleted && day === toLocalDateYMD(now)) {
        const from = hmToMinute(deleted.start);
        const to = hmToMinute(deleted.end);
        const gran = getSlotMinutes();
        const remaining = getDayEntries(day) as Array<{ start: string; end: string }>;
        for (const slot of daySlots(now)) {
          const slotMin = slot.getHours() * 60 + slot.getMinutes();
          if (slotMin + gran <= from || slotMin >= to) continue;
          if (slot.getTime() + gran * 60000 > now.getTime()) continue;
          if (!isSlotCoveredByEntries(slot, remaining)) enqueuePending(slotKey(slot), { silent: true });
        }
        try { win?.webContents.send('queue:updated'); } catch { }
      }
    } catch { /* ignore parse errors */ }
    return { ok: true, removed };
  } catch (e) {
    logIpcFailure('db:delete-entry', e);
    return { ok: false, removed: 0, error: String(e) };
  }
});

// Generic renderer -> main log sink
ipcMain.handle('log:write', (_e, entry: { level: string; message: string; meta?: any }) => {
  try { writeLog(entry.level || 'info', entry.message || '', entry.meta); return { ok: true }; } catch (e) { return { ok: false, error: String(e) }; }
});


ipcMain.handle('queue:get', () => {
  return Array.from(pending).sort();
});
ipcMain.handle(
  'queue:submit',
  (
    _e,
    payload: { slots: string[]; description: string; category: string }
  ) => {
    const created: Array<{ day: string; start: string }> = [];
    try {
      if (!payload || !Array.isArray(payload.slots)) return { ok: false, error: 'Invalid payload' };
      const description = String(payload.description ?? '').trim();
      const category = String(payload.category ?? '').trim();
      if (!description || !category) return { ok: false, error: 'Description and category are required' };

      const groupedByDay = new Map<string, any[]>();
      const coverageByDay = new Map<string, Array<{ start: string; end: string }>>();
      const consumedKeys: string[] = [];
      for (const k of payload.slots) {
        if (typeof k !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(k)) {
          return { ok: false, error: `Invalid slot key: ${String(k)}` };
        }
        const [day, hm] = k.split('T');
        const [h, m] = hm.split(':');
        const hh = Number(h);
        const mm = Number(m);
        if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
          return { ok: false, error: `Invalid slot time: ${k}` };
        }
        if (!coverageByDay.has(day)) {
          coverageByDay.set(day, (getDayEntries(day) as Array<{ start: string; end: string }>).map(e => ({ start: e.start, end: e.end })));
        }
        const dayCoverage = coverageByDay.get(day)!;
        // Only fill the parts of the slot that are still unlogged so leftovers are never overlapped.
        const slotStartMin = hh * 60 + mm;
        for (const [from, to] of uncoveredRanges(slotStartMin, slotStartMin + getSlotMinutes(), dayCoverage)) {
          const entry = { day, start: minuteToHm(from), end: minuteToHm(to), description, category };
          if (!groupedByDay.has(day)) groupedByDay.set(day, []);
          groupedByDay.get(day)!.push(entry);
          dayCoverage.push({ start: entry.start, end: entry.end });
          created.push({ day, start: entry.start });
        }
        consumedKeys.push(k);
      }
      groupedByDay.forEach((list) => saveEntries(list));
      for (const key of consumedKeys) {
        if (pending.has(key)) pending.delete(key);
      }
    } catch (e) {
      logIpcFailure('queue:submit', e);
      return { ok: false, error: String(e) };
    }
    // Notify renderer that pending slots were consumed so its badge clears quickly (optimistic before loadPending).
    try { win?.webContents.send('queue:updated'); } catch { }
    // Update lastEntryEndTime for today
    try {
      const today = toLocalDateYMD(new Date());
      const todayEntries = getDayEntries(today);
      if (todayEntries.length) {
        const last = todayEntries[todayEntries.length - 1];
        if (last?.end) {
          const [hh, mm] = last.end.split(':').map(Number);
          const [y, mo, d] = today.split('-').map(Number);
          lastEntryEndTime = new Date(y, (mo || 1) - 1, d || 1, hh, mm, 0, 0);
        }
      }
    } catch { }
    updateTrayTooltip();
    return { ok: true, created };
  }
);

// Window control handlers (invoked from renderer via preload contextBridge)
ipcMain.handle('window:minimize', () => {
  if (isDockedMode(windowMode)) win?.hide(); else win?.minimize();
  return { ok: true };
});
// Transparent windows cannot use native maximize reliably, so maximize = fill the work area.
ipcMain.handle('window:toggle-maximize', () => {
  if (!win || windowMode !== 'detached') return { ok: false, maximized: false };
  if (restoreBoundsBeforeMaximize) {
    const restore = restoreBoundsBeforeMaximize;
    restoreBoundsBeforeMaximize = null;
    setBoundsProgrammatically(restore);
  } else {
    restoreBoundsBeforeMaximize = win.getBounds();
    setBoundsProgrammatically(currentWorkArea());
  }
  sendMaximizeState();
  return { ok: true, maximized: !!restoreBoundsBeforeMaximize };
});
ipcMain.handle('window:close', () => {
  if (isDockedMode(windowMode)) win?.hide(); else win?.close();
  return { ok: true };
});

ipcMain.handle('island:get-mode', () => ({ mode: windowMode }));
ipcMain.handle('island:set-mode', (_e, payload: { mode?: unknown; focus?: unknown }) => {
  const mode = payload?.mode;
  if (mode !== 'compact' && mode !== 'expanded' && mode !== 'detached') return { ok: false, mode: windowMode };
  applyWindowMode(mode, { focus: payload?.focus === true });
  return { ok: true, mode: windowMode };
});
// Renderer picks idle vs compact so it can grow the window before, and shrink it after, its CSS morph.
ipcMain.handle('island:set-compact-idle', (_e, payload: { idle?: unknown }) => {
  const idle = payload?.idle === true;
  if (idle === compactIdle) return { ok: true };
  compactIdle = idle;
  if (win && windowMode === 'compact' && !pointerDrag) setBoundsProgrammatically(dockedBounds('compact'));
  return { ok: true };
});
ipcMain.handle('island:resize', (_e, payload: { height?: unknown }) => {
  const height = Number(payload?.height);
  if (!win || windowMode !== 'expanded' || !Number.isFinite(height)) return { ok: false };
  expandedHeight = Math.max(EXPANDED_MIN_HEIGHT, Math.round(height));
  setBoundsProgrammatically(dockedBounds('expanded'));
  return { ok: true };
});

const POINTER_DRAG_KINDS: ReadonlySet<PointerDragKind> = new Set(['move', 'resize-e', 'resize-s', 'resize-se']);
// Cursor position is read in main so drags stay correct across mixed-DPI displays.
ipcMain.on('window:pointer-drag', (_e, payload: { phase?: unknown; kind?: unknown }) => {
  if (!win) return;
  const cursor = screen.getCursorScreenPoint();
  const phase = payload?.phase;
  if (phase === 'start') {
    const kind = payload?.kind as PointerDragKind;
    if (!POINTER_DRAG_KINDS.has(kind)) return;
    if (kind !== 'move' && windowMode !== 'detached') return;
    pointerDrag = { kind, cursor, bounds: win.getBounds(), moved: false };
    return;
  }
  if (!pointerDrag) return;
  const dx = cursor.x - pointerDrag.cursor.x;
  const dy = cursor.y - pointerDrag.cursor.y;
  if (phase === 'move') {
    if (!pointerDrag.moved && Math.hypot(dx, dy) < 4) return;
    pointerDrag.moved = true;
    lastProgrammaticBoundsAt = Date.now();
    if (pointerDrag.kind === 'move' && isDockedMode(windowMode)) {
      // Stay pinned to the top edge until pulled down far enough to tear off.
      const area = currentDockArea();
      const x = clampDockedX(area, pointerDrag.bounds.x + dx, pointerDrag.bounds.width);
      win.setPosition(x, shouldDetachFromDrag(dy) ? pointerDrag.bounds.y + dy : pointerDrag.bounds.y);
    } else if (pointerDrag.kind === 'move') {
      win.setPosition(pointerDrag.bounds.x + dx, pointerDrag.bounds.y + dy);
    } else {
      win.setBounds(resizeFromDrag(pointerDrag.bounds, pointerDrag.kind, dx, dy));
    }
    return;
  }
  if (phase !== 'end') return;
  const drag = pointerDrag;
  pointerDrag = null;
  if (drag.kind === 'move' && isDockedMode(windowMode)) {
    if (drag.moved && shouldDetachFromDrag(dy)) {
      const saved = getSettings().detached_bounds;
      const size = isUsableRect(saved) ? { width: saved.width, height: saved.height } : DEFAULT_DETACHED_SIZE;
      const workArea = screen.getDisplayNearestPoint(cursor).workArea;
      applyWindowMode('detached', { bounds: detachedBoundsAtCursor(cursor, size, workArea), focus: true });
      persistDetachedBounds();
    } else {
      if (drag.moved) {
        const area = currentDockArea();
        const x = clampDockedX(area, drag.bounds.x + dx, drag.bounds.width);
        dockCenterRatio = dockRatioFromBounds(area, { x, width: drag.bounds.width });
        try { updateWindowState({ dock_center_ratio: dockCenterRatio }); } catch { }
      }
      applyWindowMode(windowMode);
    }
  } else if (windowMode === 'detached' && drag.moved) {
    persistDetachedBounds();
  }
});

app.whenReady().then(() => {
  // The renderer needs no browser permissions.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  console.log('[main] app is ready, initializing DB and window...');
  initDb();
  console.log('[main] creating main window...');
  createWindow();
  // Auto-update from GitHub release assets; failures are logged, never fatal.
  startAutoUpdate({ isPackaged: app.isPackaged, argv: process.argv, log: writeLog, updater: autoUpdater, onStatus: handleUpdateStatus });
  // Create tray icon
  try {
    const iconPath = path.join(__dirname, 'icon.png');
    let img: any;
    try { img = nativeImage.createFromPath(iconPath); } catch { }
    tray = new Tray(img && !img.isEmpty() ? img : nativeImage.createEmpty());
    updateTrayTooltip();
    // Provide a context menu so user can interact with the app from the tray
    try {
      tray.setContextMenu(buildTrayMenu());
      // Left-click toggles window visibility for quick access
      tray.on('click', () => {
        if (!win) return;
        try {
          if (win.isVisible()) {
            // On Windows a single click often means "show"; keep behavior consistent: always show & focus
            win.focus();
          } else {
            win.show(); win.focus();
          }
        } catch { }
      });
    } catch (menuErr) { console.error('[main] tray menu init failed', menuErr); }
  } catch (e) { console.error('[main] tray init failed', e); }
  // Remove default application menu (we provide custom controls in renderer)
  try { Menu.setApplicationMenu(null); } catch { }
  screen.on('display-metrics-changed', redockAfterDisplayChange);
  screen.on('display-removed', redockAfterDisplayChange);
  console.log('[main] rebuilding backlog for today...');
  rebuildBacklogForToday({ includeFuture: false });
  console.log('[main] scheduling interval ticker...');
  scheduleTicker();
  scheduleStaleCheck();
  try {
    powerMonitor.on('resume', () => resyncPendingAfterWake('resume'));
    powerMonitor.on('unlock-screen', () => resyncPendingAfterWake('unlock-screen'));
  } catch (e) { console.error('[main] powerMonitor init failed', e); }
  console.log('[main] initialization complete.');

  // Signal to renderer that core initialization (handlers + DB + window) is complete
  win?.webContents.send('app:ready');

  console.log('[main] registering app event handlers...');
  app.on('activate', () => {
    console.log('[main] app activate event');
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Clear timers proactively on quit to avoid lingering handles (housekeeping hardening)
app.on('before-quit', () => {
  try { if (tickerHandle) clearTimeout(tickerHandle); } catch { }
  try { if (staleCheckHandle) clearInterval(staleCheckHandle); } catch { }
  tickerHandle = null; staleCheckHandle = null;
});
