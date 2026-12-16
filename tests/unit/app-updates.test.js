import { EventEmitter } from 'node:events';
import assert from 'node:assert/strict';
import test from 'node:test';
import { StudioUpdates } from '../../src/main/app-updates.js';

function fixture(prefs = {}) {
  const updater = new EventEmitter();
  let downloads = 0;
  const installs = [];
  updater.checkForUpdates = async () => ({ isUpdateAvailable: true, updateInfo: { version: '1.0.0' } });
  updater.downloadUpdate = async () => { downloads++; };
  updater.quitAndInstall = (...args) => installs.push(args);
  const service = new StudioUpdates(updater, {autoDownload:false, autoInstall:false, ...prefs}, () => {});
  return { service, updater, downloads: () => downloads, installs };
}

test('manual discovery, download, and install are independent', async () => {
  const {service, downloads, installs} = fixture();
  await service.check();
  assert.equal(service.state.phase, 'available');
  assert.equal(downloads(), 0);
  await service.download();
  assert.equal(service.state.phase, 'ready');
  const event = {preventDefault() {}};
  assert.equal(service.installOnQuit(event, false), false);
  assert.equal(service.installOnQuit(event, true), true);
  assert.deepEqual(installs, [[true, true]]);
});

test('automatic download stages once and respects the latest install preference at quit', async () => {
  const {service, downloads, installs} = fixture({autoDownload:true, autoInstall:true});
  await Promise.all([service.check(), service.check()]);
  assert.equal(downloads(), 1);
  service.configure({autoDownload:false, autoInstall:false});
  const event = {preventDefault() {}};
  assert.equal(service.installOnQuit(event, false), false);
  service.configure({autoDownload:false, autoInstall:true});
  assert.equal(service.installOnQuit(event, false), true);
  assert.deepEqual(installs, [[true,false]]);
});

test('missing public feed and failed downloads never trigger an install', async () => {
  const {service, updater, installs} = fixture({autoDownload:true, autoInstall:true});
  const quit = {preventDefault() { assert.fail('A failed update blocked quitting'); }};
  updater.downloadUpdate = async () => { throw Error('Checksum mismatch'); };
  await service.check();
  assert.equal(service.state.phase, 'error');
  assert.equal(service.installOnQuit(quit, false), false);
  updater.checkForUpdates = async () => { throw Object.assign(Error(), {code:'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND'}); };
  await service.check();
  assert.match(service.state.message, /No public update/);
  assert.equal(service.installOnQuit(quit, false), false);
  assert.deepEqual(installs, []);
});
