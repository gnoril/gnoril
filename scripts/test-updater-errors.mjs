import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const updaterSource = readFileSync(new URL('../src/main/updater.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(updaterSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
});

function startUpdater() {
  const handlers = new Map();
  const listeners = new Map();
  const statuses = [];
  const warnings = [];
  const timers = [];
  const updater = { on: (event, callback) => listeners.set(event, callback) };
  const modules = {
    electron: {
      app: { getPath: () => '/not-accessed', isPackaged: true },
      ipcMain: { handle: (channel, callback) => handlers.set(channel, callback) },
    },
    'electron-updater': { autoUpdater: updater },
    fs: { readFileSync: () => '{"autoUpdate":true}' },
    path: { join: (...parts) => parts.join('/') },
  };
  const context = {
    exports: {},
    require: (name) => {
      assert.ok(Object.hasOwn(modules, name), `unexpected import: ${name}`);
      return modules[name];
    },
    console: { warn: (...parts) => warnings.push(parts), error: (...parts) => warnings.push(parts) },
    setTimeout: (callback) => timers.push(callback),
  };
  vm.runInNewContext(outputText, context);
  context.exports.initUpdater(() => ({
    isDestroyed: () => false,
    webContents: { send: (_topic, status) => statuses.push(status) },
  }));
  return { updater, handlers, listeners, statuses, warnings, timers };
}

const diagnostic = 'internal update response details';

test('missing update metadata shows the same readable message in IPC and status', async () => {
  const { updater, handlers, statuses } = startUpdater();
  updater.checkForUpdates = async () => {
    throw { statusCode: 404, message: diagnostic };
  };
  const result = await handlers.get('gnoril:updater-check')();
  assert.equal(result.ok, false);
  assert.equal(result.error, "Update metadata isn't ready yet. Please try again in a few minutes.");
  assert.equal(statuses.at(-1).error, result.error);
});

test('network and rate limits are distinct in update events', () => {
  const { listeners, statuses } = startUpdater();
  const fail = listeners.get('error');

  fail({ code: 'ENOTFOUND', message: diagnostic });
  assert.equal(statuses.at(-1).error, 'Unable to reach the update server. Check your internet connection and try again.');

  fail({ statusCode: 429, message: diagnostic });
  assert.equal(statuses.at(-1).error, 'The update server is rate-limiting requests. Please try again later.');
});

test('unknown download errors never send the underlying response to the renderer', async () => {
  const { updater, handlers, statuses } = startUpdater();
  updater.downloadUpdate = async () => { throw new Error(diagnostic); };
  const result = await handlers.get('gnoril:updater-download')();
  assert.equal(result.error, 'Failed to download the update. Please try again later.');
  assert.equal(statuses.at(-1).error, result.error);
});

test('startup logs omit raw updater responses', async () => {
  const { updater, timers, warnings } = startUpdater();
  updater.checkForUpdatesAndNotify = async () => { throw new Error(diagnostic); };
  assert.equal(timers.length, 1);
  timers[0]();
  await Promise.resolve();
  assert.ok(warnings.length);
  assert.ok(!JSON.stringify(warnings).includes(diagnostic));
});
