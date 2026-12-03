import { EventEmitter } from 'node:events';
import {
  startAutoUpdate,
  UPDATE_BASE_URL,
  watchUpdateStatus,
  type UpdateElectronAppModule,
  type UpdateEventSource,
  type UpdateLog,
  type UpdateStatus
} from '../auto-update';

describe('auto-update', () => {
  const packagedArgv = ['C:\\app\\JF LoggR.exe'];

  function fakeModule(impl: UpdateElectronAppModule['updateElectronApp'] = () => ({})) {
    const updateElectronApp = jest.fn(impl);
    const mod = { updateElectronApp, UpdateSourceType: { ElectronPublicUpdateService: 0, StaticStorage: 1 } };
    return { mod: mod as unknown as UpdateElectronAppModule, updateElectronApp };
  }

  test('uses GitHub release assets directly as the update source', () => {
    const { mod, updateElectronApp } = fakeModule();
    const log = jest.fn<void, Parameters<UpdateLog>>();

    expect(startAutoUpdate({ isPackaged: true, argv: packagedArgv, log, load: () => mod })).toBe(true);
    expect(updateElectronApp.mock.calls[0][0].updateSource).toEqual({
      type: 1,
      baseUrl: UPDATE_BASE_URL
    });
  });

  test('installs silently on next launch instead of prompting for a restart', () => {
    const { mod, updateElectronApp } = fakeModule();
    startAutoUpdate({ isPackaged: true, argv: packagedArgv, log: jest.fn(), load: () => mod });

    expect(updateElectronApp.mock.calls[0][0].notifyUser).toBe(false);
  });

  test('init failures are written to the log instead of escaping', () => {
    const { mod } = fakeModule(() => { throw new Error('repo not found'); });
    const log = jest.fn<void, Parameters<UpdateLog>>();

    expect(() => startAutoUpdate({ isPackaged: true, argv: packagedArgv, log, load: () => mod })).not.toThrow();
    expect(log).toHaveBeenCalledWith('error', 'Auto-update init failed', expect.objectContaining({ message: 'repo not found' }));
  });

  test('updater runtime errors reach the log at error level', () => {
    const { mod, updateElectronApp } = fakeModule();
    const log = jest.fn<void, Parameters<UpdateLog>>();
    startAutoUpdate({ isPackaged: true, argv: packagedArgv, log, load: () => mod });

    const logger = updateElectronApp.mock.calls[0][0].logger!;
    logger.log('updater error');
    logger.log(new Error('network down'));

    expect(log).toHaveBeenCalledWith('info', '[update] updater error');
    expect(log).toHaveBeenCalledWith('error', 'Auto-update error', expect.objectContaining({ message: 'network down' }));
  });

  test('does not start in development or during Squirrel lifecycle events', () => {
    const { mod, updateElectronApp } = fakeModule();
    const log = jest.fn<void, Parameters<UpdateLog>>();

    expect(startAutoUpdate({ isPackaged: false, argv: packagedArgv, log, load: () => mod })).toBe(false);
    expect(startAutoUpdate({ isPackaged: true, argv: [...packagedArgv, '--squirrel-firstrun'], log, load: () => mod })).toBe(false);
    expect(updateElectronApp).not.toHaveBeenCalled();
  });

  describe('update status', () => {
    function fakeUpdater() {
      const emitter = new EventEmitter();
      return { emitter, updater: emitter as unknown as UpdateEventSource };
    }

    test('reports downloading and ready once per release despite hourly re-checks', () => {
      const { emitter, updater } = fakeUpdater();
      const { mod } = fakeModule();
      const onStatus = jest.fn<void, [UpdateStatus]>();
      startAutoUpdate({ isPackaged: true, argv: packagedArgv, log: jest.fn(), load: () => mod, updater, onStatus });

      emitter.emit('update-available');
      emitter.emit('update-available');
      emitter.emit('update-downloaded', {}, '', '1.2.0');
      emitter.emit('update-available');
      emitter.emit('update-downloaded', {}, '', '1.2.0');

      expect(onStatus.mock.calls.map(c => c[0])).toEqual([
        { state: 'downloading' },
        { state: 'ready', version: '1.2.0' }
      ]);
    });

    test('reports ready again when a newer release is downloaded', () => {
      const { emitter, updater } = fakeUpdater();
      const onStatus = jest.fn<void, [UpdateStatus]>();
      watchUpdateStatus(updater, onStatus);

      emitter.emit('update-downloaded', {}, '', '1.2.0');
      emitter.emit('update-downloaded', {}, '', '1.3.0');

      expect(onStatus).toHaveBeenLastCalledWith({ state: 'ready', version: '1.3.0' });
      expect(onStatus).toHaveBeenCalledTimes(2);
    });
  });
});
