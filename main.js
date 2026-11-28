'use strict';
// Electron-Hauptprozess: öffnet das Fenster und reicht Aufrufe der Oberfläche an die Engine weiter.
const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { createApi } = require('./engine/api');

let win = null;
const isMac = process.platform === 'darwin';
const BAR = { dark: { color: '#181d28', symbolColor: '#98a2b7' }, light: { color: '#ffffff', symbolColor: '#5a657c' } };

const api = createApi({
  userDataDir: app.getPath('userData'),
  emit: (name, payload) => { if (win && !win.isDestroyed()) win.webContents.send('uers:event', name, payload); },
});

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name), d = path.join(dst, ent.name);
    if (ent.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1480, height: 920, minWidth: 1040, minHeight: 620, show: false,
    backgroundColor: '#12161f', title: 'UE Refactor Studio',
    icon: path.join(__dirname, 'renderer', 'icon.png'),
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    titleBarOverlay: isMac ? undefined : Object.assign({ height: 44 }, BAR.dark),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // Externe Links nie im App-Fenster öffnen
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('closed', () => { win = null; });
}

function buildMenu() {
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { label: 'Datei', submenu: [
      { label: 'Ordner öffnen …', accelerator: 'CmdOrCtrl+O', click: () => win && win.webContents.send('uers:event', 'menu', 'open') },
      { type: 'separator' }, isMac ? { role: 'close', label: 'Fenster schließen' } : { role: 'quit', label: 'Beenden' },
    ] },
    { label: 'Bearbeiten', submenu: [{ role: 'undo', label: 'Widerrufen' }, { role: 'redo', label: 'Wiederholen' }, { type: 'separator' }, { role: 'cut', label: 'Ausschneiden' }, { role: 'copy', label: 'Kopieren' }, { role: 'paste', label: 'Einsetzen' }, { role: 'selectAll', label: 'Alles auswählen' }] },
    { label: 'Darstellung', submenu: [{ role: 'resetZoom', label: 'Originalgröße' }, { role: 'zoomIn', label: 'Vergrößern' }, { role: 'zoomOut', label: 'Verkleinern' }, { type: 'separator' }, { role: 'togglefullscreen', label: 'Vollbild' }, { role: 'toggleDevTools', label: 'Entwicklerwerkzeuge' }] },
    { role: 'windowMenu', label: 'Fenster' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

ipcMain.handle('uers:api', async (_e, method, args) => {
  try {
    if (typeof method !== 'string' || !Object.prototype.hasOwnProperty.call(api, method)) throw new Error('Unbekannter Aufruf: ' + method);
    return { ok: true, value: await api[method](args || {}) };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err), code: err && err.code ? err.code : null };
  }
});

ipcMain.handle('uers:pickFolder', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Quellordner wählen', buttonLabel: 'Ordner öffnen', properties: ['openDirectory'] });
  return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
});

ipcMain.handle('uers:reveal', async (_e, target) => {
  if (typeof target !== 'string') return false;
  let p = target;
  while (p && !fs.existsSync(p)) { const up = path.dirname(p); if (up === p) return false; p = up; }
  if (fs.statSync(p).isDirectory()) { await shell.openPath(p); } else shell.showItemInFolder(p);
  return true;
});

// Das Beispielprojekt wird in den Benutzerordner kopiert, damit es beschreibbar ist.
ipcMain.handle('uers:openSample', async () => {
  const src = path.join(app.isPackaged ? process.resourcesPath : __dirname, 'sample', 'DemoProject');
  const dst = path.join(app.getPath('userData'), 'Beispielprojekt', 'DemoProject');
  fs.rmSync(dst, { recursive: true, force: true });
  copyDir(src, dst);
  return path.join(dst, 'Source');
});

ipcMain.on('uers:setTheme', (_e, theme) => {
  if (!win || win.isDestroyed()) return;
  const t = theme === 'light' ? 'light' : 'dark';
  win.setBackgroundColor(t === 'light' ? '#eef1f6' : '#12161f');
  if (!isMac && win.setTitleBarOverlay) { try { win.setTitleBarOverlay(Object.assign({ height: 44 }, BAR[t])); } catch (e) { /* nicht unterstützt */ } }
});

const single = app.requestSingleInstanceLock();
if (!single) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    buildMenu(); createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => { if (!isMac) app.quit(); });
}
