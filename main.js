'use strict';
// Electron main process: opens the window and forwards calls from the UI to the engine.
const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { createApi } = require('./engine/api');
const { T } = require('./engine/i18n');

let win = null;
let api = null;
const isMac = process.platform === 'darwin';
const SMOKE = process.argv.includes('--smoke-test'); // used by CI: start, open the sample project, select a symbol, exit
const BAR = { dark: { color: '#181d28', symbolColor: '#98a2b7' }, light: { color: '#ffffff', symbolColor: '#5a657c' } };

if (SMOKE) app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'uers-smoke-')));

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
  win.once('ready-to-show', () => { if (!SMOKE) win.show(); });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // never open external links inside the app window
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('closed', () => { win = null; });
  if (SMOKE) win.webContents.once('did-finish-load', runSmokeTest);
}

function buildMenu() {
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { label: T('File'), submenu: [
      { label: T('Open folder …'), accelerator: 'CmdOrCtrl+O', click: () => win && win.webContents.send('uers:event', 'menu', 'open') },
      { type: 'separator' }, isMac ? { role: 'close', label: T('Close window') } : { role: 'quit', label: T('Quit') },
    ] },
    { label: T('Edit'), submenu: [{ role: 'undo', label: T('Undo') }, { role: 'redo', label: T('Redo') }, { type: 'separator' }, { role: 'cut', label: T('Cut') }, { role: 'copy', label: T('Copy') }, { role: 'paste', label: T('Paste') }, { role: 'selectAll', label: T('Select all') }] },
    { label: T('View'), submenu: [{ role: 'resetZoom', label: T('Actual size') }, { role: 'zoomIn', label: T('Zoom in') }, { role: 'zoomOut', label: T('Zoom out') }, { type: 'separator' }, { role: 'togglefullscreen', label: T('Toggle full screen') }, { role: 'toggleDevTools', label: T('Developer tools') }] },
    { role: 'windowMenu', label: T('Window') },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function registerIpc() {
  ipcMain.handle('uers:api', async (_e, method, args) => {
    try {
      if (typeof method !== 'string' || method[0] === '_' || !Object.prototype.hasOwnProperty.call(api, method)) throw new Error('Unknown call: ' + method);
      return { ok: true, value: await api[method](args || {}) };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err), code: err && err.code ? err.code : null };
    }
  });

  ipcMain.handle('uers:pickFolder', async () => {
    const r = await dialog.showOpenDialog(win, { title: T('Choose folder'), buttonLabel: T('Open folder'), properties: ['openDirectory'] });
    return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
  });

  ipcMain.handle('uers:reveal', async (_e, target) => {
    if (typeof target !== 'string') return false;
    let p = target;
    while (p && !fs.existsSync(p)) { const up = path.dirname(p); if (up === p) return false; p = up; }
    if (fs.statSync(p).isDirectory()) { await shell.openPath(p); } else shell.showItemInFolder(p);
    return true;
  });

  // The sample project is copied into the user data folder so it is writable.
  ipcMain.handle('uers:openSample', async () => {
    const src = path.join(app.isPackaged ? process.resourcesPath : __dirname, 'sample', 'DemoProject');
    const dst = path.join(app.getPath('userData'), 'SampleProject', 'DemoProject');
    fs.rmSync(dst, { recursive: true, force: true });
    copyDir(src, dst);
    return path.join(dst, 'Source');
  });

  ipcMain.on('uers:setTheme', (_e, theme) => {
    if (!win || win.isDestroyed()) return;
    const t = theme === 'light' ? 'light' : 'dark';
    win.setBackgroundColor(t === 'light' ? '#eef1f6' : '#12161f');
    if (!isMac && win.setTitleBarOverlay) { try { win.setTitleBarOverlay(Object.assign({ height: 44 }, BAR[t])); } catch (e) { /* not supported */ } }
  });

  // the UI switched the language: the engine already knows, only the menu needs rebuilding
  ipcMain.on('uers:setLang', () => buildMenu());
}

// CI smoke test: drives the real window once and reports through the exit code.
// A packaged Windows app has no console, so the result line can also go to the file in UERS_SMOKE_OUT.
function report(line) {
  console.log(line);
  if (process.env.UERS_SMOKE_OUT) { try { fs.writeFileSync(process.env.UERS_SMOKE_OUT, line + '\n'); } catch (e) { /* the exit code still tells */ } }
}

async function runSmokeTest() {
  const timer = setTimeout(() => { report('SMOKE FAILED: timeout'); app.exit(1); }, 60000);
  try {
    const result = await win.webContents.executeJavaScript(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const until = async (fn, label) => { for (let i = 0; i < 150; i++) { const v = fn(); if (v) return v; await wait(100); } throw new Error('timeout waiting for ' + label); };
      if (!window.api) throw new Error('preload bridge missing');
      (await until(() => document.querySelector('#w-sample'), 'welcome page')).click();
      await until(() => document.querySelector('#tree .row[data-file]'), 'file tree');
      await until(() => document.querySelector('#code-window .id'), 'code view');
      (await until(() => document.querySelector('#outline .row'), 'outline')).click();
      await until(() => document.querySelector('.node .name'), 'analysis');
      await until(() => document.querySelector('.oc-row'), 'occurrences');
      document.querySelector('#btn-lang').click();
      await until(() => document.documentElement.lang !== 'en' || document.querySelector('#btn-lang').textContent === 'DE', 'language switch');
      return { files: document.querySelectorAll('#tree .row[data-file]').length, symbol: document.querySelector('.node .name').textContent, occurrences: document.querySelectorAll('.oc-row').length, lang: document.documentElement.lang };
    })()`);
    clearTimeout(timer);
    if (!(result.files > 0 && result.occurrences > 0)) throw new Error('unexpected result ' + JSON.stringify(result));
    report('SMOKE OK ' + JSON.stringify(Object.assign(result, { packaged: app.isPackaged, version: app.getVersion() })));
    app.exit(0);
  } catch (err) {
    clearTimeout(timer);
    report('SMOKE FAILED: ' + (err && err.message ? err.message : err));
    app.exit(1);
  }
}

const single = SMOKE || app.requestSingleInstanceLock();
if (!single) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    api = createApi({
      userDataDir: app.getPath('userData'),
      locale: SMOKE ? 'en' : app.getLocale(),
      emit: (name, payload) => { if (win && !win.isDestroyed()) win.webContents.send('uers:event', name, payload); },
    });
    registerIpc(); buildMenu(); createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => { if (!isMac || SMOKE) app.quit(); });
}
