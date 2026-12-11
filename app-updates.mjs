// Stage updates separately from installing them. Only the normal quit path can
// invoke the installer, after the window's unsaved-document prompt has passed.
export class StudioUpdates {
  constructor(updater, preferences, publish) {
    this.updater = updater;
    this.preferences = preferences;
    this.publish = publish;
    this.state = { phase: 'idle', message: '', ...preferences };
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.on('error', error => this.fail(error));
    updater.on('download-progress', progress => {
      this.set({ phase: 'downloading', message: 'Downloading update · ' + Math.floor(progress.percent) + '%' });
    });
  }
  set(change) {
    Object.assign(this.state, change);
    this.publish({ ...this.state });
    return this.state;
  }
  configure(preferences) {
    this.preferences = preferences;
    this.set(preferences);
    if (preferences.autoDownload) {
      if (this.state.phase === 'available') void this.download();
      else if (['idle', 'current', 'error'].includes(this.state.phase)) void this.check();
    }
  }
  fail(error) {
    if (error.code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND')
      return this.set({ phase: 'current', message: 'No public update is available for this platform.' });
    return this.set({ phase: 'error', message: error.message || 'Update failed.' });
  }
  async check() {
    if (['checking', 'downloading', 'ready', 'installing'].includes(this.state.phase)) return this.state;
    this.set({ phase: 'checking', message: 'Checking for Studio updates…' });
    try {
      const result = await this.updater.checkForUpdates();
      if (!result) return this.set({ phase: 'idle', message: 'App updates are available in installed release builds.' });
      if (!result.isUpdateAvailable) return this.set({ phase: 'current', message: 'NuSMV Studio is up to date.' });
      this.set({ phase: 'available', version: result.updateInfo.version, message: 'Studio ' + result.updateInfo.version + ' is available.' });
      if (this.preferences.autoDownload) return this.download();
    } catch (error) { this.fail(error); }
    return this.state;
  }
  async download() {
    if (this.state.phase !== 'available') return this.state;
    this.set({ phase: 'downloading', message: 'Downloading Studio ' + this.state.version + '…' });
    try {
      await this.updater.downloadUpdate();
      return this.set({ phase: 'ready', message: 'Studio ' + this.state.version + ' is ready to install.' });
    } catch (error) { return this.fail(error); }
  }
  installOnQuit(event, restart) {
    if (this.state.phase !== 'ready' || !(restart || this.preferences.autoInstall)) return false;
    event.preventDefault();
    this.set({ phase: 'installing', message: 'Installing update…' });
    this.updater.autoRunAppAfterInstall = restart;
    try { this.updater.quitAndInstall(true, restart); }
    catch (error) { this.fail(error); }
    return true;
  }
}
