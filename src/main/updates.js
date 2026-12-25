// ===== UPDATES =====
// update-electron-app checks every hour; this adds a check the user can start and see.

const { once } = require('events');
const { app, autoUpdater, dialog } = require('electron');

let status = 'idle';
autoUpdater.on('checking-for-update', () => { status = 'checking'; });
autoUpdater.on('update-available', () => { status = 'downloading'; });
autoUpdater.on('update-not-available', () => { status = 'idle'; });
autoUpdater.on('update-downloaded', () => { status = 'ready'; });
autoUpdater.on('error', () => { status = 'idle'; });

function startAutoUpdates() {
  if (!app.isPackaged) return;
  const { updateElectronApp } = require('update-electron-app');
  updateElectronApp({
    repo: 'PrarthanAgarwal/Flowpad',
    updateInterval: '1 hour',
    logger: console
  });
}

// Resolves to whether an update was found, and rejects if the check fails.
async function findUpdate() {
  const done = new AbortController();
  const result = Promise.race([
    once(autoUpdater, 'update-available', { signal: done.signal }).then(() => true),
    once(autoUpdater, 'update-not-available', { signal: done.signal }).then(() => false)
  ]);
  try {
    // Starting a second check while one is running is an error, so wait for that one instead.
    if (status !== 'checking') autoUpdater.checkForUpdates();
    return await result;
  } finally {
    done.abort();
  }
}

async function checkForUpdates(window) {
  const show = options => dialog.showMessageBox(window, { type: 'info', buttons: ['OK'], ...options });
  if (!app.isPackaged) return show({ message: 'Updates only work in the installed app.' });

  if (status === 'ready') {
    const { response } = await show({
      message: 'An update is ready to install.',
      detail: 'Flowpad will save your note, then restart.',
      buttons: ['Restart Now', 'Later'],
      cancelId: 1
    });
    if (response === 0) autoUpdater.quitAndInstall();
    return;
  }

  try {
    if (status !== 'downloading' && !await findUpdate()) {
      return show({ message: 'You’re up to date.', detail: `Flowpad ${app.getVersion()} is the latest version.` });
    }
  } catch (error) {
    console.error('Update check failed:', error);
    return show({ type: 'warning', message: 'Couldn’t check for updates.', detail: 'Check your internet connection and try again.' });
  }
  return show({ message: 'An update is downloading.', detail: 'You can keep writing. Flowpad will ask to restart when it’s ready.' });
}

module.exports = { startAutoUpdates, checkForUpdates };
