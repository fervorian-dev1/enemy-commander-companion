const { app, BrowserWindow, dialog } = require('electron');
const port = Number(process.env.PORT || 8787);
let window;
app.whenReady().then(async () => {
  process.env.ENEMY_COMMANDER_DESKTOP = '1';
  try {
    const { startServer } = await import('../server.mjs');
    await startServer();
  } catch (error) {
    dialog.showErrorBox('Enemy Commander could not start', `Port ${port} is already in use. Close another Enemy Commander window and try again.\n\n${error.message}`);
    app.quit(); return;
  }
  window = new BrowserWindow({ width: 1120, height: 820, minWidth: 850, minHeight: 650, title: 'Enemy Commander Companion', webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  await window.loadURL(`http://127.0.0.1:${port}/#desktop`);
  window.on('closed', () => { window = null; });
});
app.on('window-all-closed', () => app.quit());
