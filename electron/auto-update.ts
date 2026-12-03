import type { ILogger, IUpdateElectronAppOptions, UpdateSourceType } from 'update-electron-app';

export const UPDATE_BASE_URL = 'https://github.com/tmb-jyskefinans-dk/JFLoggeR/releases/latest/download';
export const UPDATE_INTERVAL = '1 hour';

export type UpdateLogLevel = 'info' | 'warn' | 'error';
export type UpdateLog = (level: UpdateLogLevel, message: string, meta?: unknown) => void;

export interface UpdateElectronAppModule {
  updateElectronApp: (opts: IUpdateElectronAppOptions) => unknown;
  UpdateSourceType: typeof UpdateSourceType;
}

export type UpdateStatus =
  | { state: 'idle' }
  | { state: 'downloading' }
  | { state: 'ready'; version?: string };

/** The subset of Electron's autoUpdater used to follow download progress. */
export interface UpdateEventSource {
  on(event: 'update-available', listener: () => void): unknown;
  on(event: 'update-downloaded', listener: (event: unknown, releaseNotes: string, releaseName: string) => void): unknown;
}

export interface StartAutoUpdateOptions {
  isPackaged: boolean;
  argv: readonly string[];
  log: UpdateLog;
  load?: () => UpdateElectronAppModule;
  updater?: UpdateEventSource;
  onStatus?: (status: UpdateStatus) => void;
}

/**
 * Reports each download once: the periodic re-checks fire both events again for a release that is
 * already downloaded. A newer release downloaded later is reported as ready again.
 */
export function watchUpdateStatus(source: UpdateEventSource, onStatus: (status: UpdateStatus) => void): void {
  let status: UpdateStatus = { state: 'idle' };
  source.on('update-available', () => {
    if (status.state !== 'idle') return;
    status = { state: 'downloading' };
    onStatus(status);
  });
  source.on('update-downloaded', (_event, _notes, releaseName) => {
    const version = typeof releaseName === 'string' && releaseName.trim() ? releaseName.trim() : undefined;
    if (status.state === 'ready' && status.version === version) return;
    status = { state: 'ready', version };
    onStatus(status);
  });
}

function errorMeta(err: unknown): { message: string; stack?: string } {
  if (err instanceof Error) return { message: err.message, stack: err.stack };
  return { message: String(err) };
}

function formatArg(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  try { return JSON.stringify(arg); } catch { return String(arg); }
}

export function createUpdateLogger(log: UpdateLog): ILogger {
  const write = (level: UpdateLogLevel) => (...args: unknown[]) => {
    const err = args.find((a): a is Error => a instanceof Error);
    if (err) {
      log('error', 'Auto-update error', errorMeta(err));
      return;
    }
    log(level, `[update] ${args.map(formatArg).join(' ')}`);
  };
  return { log: write('info'), info: write('info'), warn: write('warn'), error: write('error') };
}

/**
 * Starts periodic update checks against the latest GitHub release. Call after the app is ready so
 * initialization runs synchronously inside this guard: an escaping error would otherwise reach the
 * process-level handler, which shuts the packaged app down. Returns whether checks were started.
 */
export function startAutoUpdate({ isPackaged, argv, log, load, updater, onStatus }: StartAutoUpdateOptions): boolean {
  if (!isPackaged) {
    log('info', 'Auto-update skipped (development build)');
    return false;
  }
  // Squirrel holds a lock on the install during its lifecycle events, including the first run.
  const squirrelArg = argv.find(a => a.startsWith('--squirrel-'));
  if (squirrelArg) {
    log('info', 'Auto-update skipped during Squirrel event', { event: squirrelArg });
    return false;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = load ? load() : (require('update-electron-app') as UpdateElectronAppModule);
    if (updater && onStatus) watchUpdateStatus(updater, onStatus);
    mod.updateElectronApp({
      updateSource: { type: mod.UpdateSourceType.StaticStorage, baseUrl: UPDATE_BASE_URL },
      updateInterval: UPDATE_INTERVAL,
      logger: createUpdateLogger(log),
      // No modal restart prompt: onStatus lets the app notify instead, and Squirrel applies a
      // downloaded update the next time the app starts if the user does not restart right away.
      notifyUser: false
    });
    log('info', 'Auto-update started', { baseUrl: UPDATE_BASE_URL, interval: UPDATE_INTERVAL });
    return true;
  } catch (err) {
    log('error', 'Auto-update init failed', errorMeta(err));
    return false;
  }
}
