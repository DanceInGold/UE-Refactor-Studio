'use strict';
// Connection to the installed Unreal Engine: find the engine for a project, compile the project
// and let the editor itself load and resave the affected assets (ResavePackages).
// This way Unreal writes the new names into the Blueprints – assets are never patched by hand.
const { T } = require('./i18n');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const exists = (p) => { try { return fs.existsSync(p); } catch (e) { return false; } };
const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { return null; } };

function engineVersion(root) {
  const v = readJson(path.join(root, 'Engine', 'Build', 'Build.version'));
  return v && v.MajorVersion !== undefined ? v.MajorVersion + '.' + v.MinorVersion + (v.PatchVersion !== undefined ? '.' + v.PatchVersion : '') : null;
}
const isEngineRoot = (root) => !!root && exists(path.join(root, 'Engine', 'Binaries'));

function launcherInstalls() {
  const files = [];
  if (process.platform === 'win32') files.push(path.join(process.env.PROGRAMDATA || 'C:\\ProgramData', 'Epic', 'UnrealEngineLauncher', 'LauncherInstalled.dat'));
  else if (process.platform === 'darwin') files.push(path.join(os.homedir(), 'Library', 'Application Support', 'Epic', 'UnrealEngineLauncher', 'LauncherInstalled.dat'));
  const out = [];
  for (const f of files) {
    const j = readJson(f);
    for (const it of (j && j.InstallationList) || []) if (it.AppName && it.InstallLocation) out.push({ app: it.AppName, root: it.InstallLocation });
  }
  return out;
}

function sourceBuilds() { // source builds of the engine are registered under a GUID
  const out = {};
  if (process.platform === 'win32') {
    try {
      const txt = execFileSync('reg', ['query', 'HKCU\\Software\\Epic Games\\Unreal Engine\\Builds'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      for (const line of txt.split(/\r?\n/)) { const m = /^\s*(\{[0-9A-Fa-f-]+\})\s+REG_SZ\s+(.+?)\s*$/.exec(line); if (m) out[m[1].toUpperCase()] = m[2]; }
    } catch (e) { /* no entry */ }
  } else {
    const ini = process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support', 'Epic', 'UnrealEngine', 'Install.ini')
      : path.join(os.homedir(), '.config', 'Epic', 'UnrealEngine', 'Install.ini');
    try {
      for (const line of fs.readFileSync(ini, 'utf8').split(/\r?\n/)) { const m = /^\s*(\{?[0-9A-Fa-f-]{32,}\}?)\s*=\s*(.+?)\s*$/.exec(line); if (m) out[m[1].toUpperCase().replace(/^([^{])/, '{$1').replace(/([^}])$/, '$1}')] = m[2]; }
    } catch (e) { /* no such file */ }
  }
  return out;
}

function findEngine(P, manualRoot) {
  if (manualRoot) return isEngineRoot(manualRoot) ? { root: manualRoot, source: 'manual', version: engineVersion(manualRoot) } : { root: manualRoot, source: 'manual', invalid: true };
  if (!P.projectFile || P.isPlugin) return null;
  const up = readJson(P.projectFile) || {};
  const assoc = String(up.EngineAssociation || '').trim();
  const ok = (root, source) => (isEngineRoot(root) ? { root, source, version: engineVersion(root) || (/^\d/.test(assoc) ? assoc : null), assoc } : null);
  if (/^\d+\.\d+/.test(assoc)) {
    const hit = launcherInstalls().find((x) => x.app === 'UE_' + assoc);
    if (hit) { const r = ok(hit.root, 'launcher'); if (r) return r; }
    const guesses = process.platform === 'win32'
      ? [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Epic Games', 'UE_' + assoc)]
      : process.platform === 'darwin' ? ['/Users/Shared/Epic Games/UE_' + assoc] : [path.join(os.homedir(), 'UnrealEngine', 'UE_' + assoc)];
    for (const g of guesses) { const r = ok(g, 'standard'); if (r) return r; }
  } else if (/^\{?[0-9A-Fa-f-]{32,}\}?$/.test(assoc)) {
    const builds = sourceBuilds();
    const key = assoc.toUpperCase().replace(/^([^{])/, '{$1').replace(/([^}])$/, '$1}');
    if (builds[key]) { const r = ok(builds[key], 'registry'); if (r) return r; }
  } else if (!assoc) {
    let cur = P.projectRoot;
    for (let i = 0; i < 6; i++) { const up2 = path.dirname(cur); if (up2 === cur) break; cur = up2; const r = ok(cur, 'parent'); if (r) return r; }
  }
  return { root: null, assoc, missing: true };
}

function engineTools(root) {
  const plat = process.platform === 'win32' ? 'Win64' : process.platform === 'darwin' ? 'Mac' : 'Linux';
  const bin = path.join(root, 'Engine', 'Binaries', plat);
  const ext = process.platform === 'win32' ? '.exe' : '';
  const editors = ['UnrealEditor-Cmd' + ext, 'UE4Editor-Cmd' + ext];
  if (process.platform === 'darwin') editors.push(path.join('UnrealEditor.app', 'Contents', 'MacOS', 'UnrealEditor'), path.join('UE4Editor.app', 'Contents', 'MacOS', 'UE4Editor'));
  const editorCmd = editors.map((e) => path.join(bin, e)).find(exists) || null;
  const batch = path.join(root, 'Engine', 'Build', 'BatchFiles');
  const buildScript = [process.platform === 'win32' ? path.join(batch, 'Build.bat') : path.join(batch, plat, 'Build.sh')].find(exists) || null;
  return { plat, editorCmd, buildScript };
}

function editorTarget(P) {
  const src = path.join(P.projectRoot, 'Source');
  try {
    const hit = fs.readdirSync(src).find((n) => /Editor\.Target\.cs$/i.test(n));
    if (hit) return hit.replace(/\.Target\.cs$/i, '');
  } catch (e) { /* no Source folder */ }
  return P.projectName + 'Editor';
}

// Asset file -> package name (/Game/Folder/Asset or /PluginName/Folder/Asset)
function packageName(P, abs) {
  const noExt = abs.replace(/\.(uasset|umap)$/i, '');
  const content = path.join(P.projectRoot, 'Content') + path.sep;
  if (abs.startsWith(content)) return '/Game/' + noExt.slice(content.length).split(path.sep).join('/');
  const plugins = path.join(P.projectRoot, 'Plugins') + path.sep;
  if (abs.startsWith(plugins)) {
    const parts = noExt.slice(plugins.length).split(path.sep);
    const ci = parts.indexOf('Content');
    if (ci > 0) return '/' + parts[ci - 1] + '/' + parts.slice(ci + 1).join('/');
  }
  return null;
}

const quote = (a) => (/[\s"&()^%!]/.test(a) ? '"' + a.replace(/"/g, '\\"') + '"' : a);

function buildCommand(P, eng, tools) {
  const args = [editorTarget(P), tools.plat, 'Development', '-Project=' + P.projectFile, '-WaitMutex'];
  return { cmd: tools.buildScript, args, script: true, display: [tools.buildScript].concat(args).map(quote).join(' ') };
}

function resaveCommand(P, eng, tools, assetsAbs, opts) {
  const pkgs = assetsAbs.map((a) => packageName(P, a)).filter(Boolean);
  const args = [P.projectFile, '-run=ResavePackages'].concat(pkgs.map((p) => '-Package=' + p), ['-IgnoreChangelist', '-NoShaderCompile', '-unattended', '-nopause', '-nosplash', '-stdout']);
  if (opts && opts.autoCheckout) args.push('-AutoCheckOut');
  return { cmd: tools.editorCmd, args, script: false, packages: pkgs, display: [tools.editorCmd || 'UnrealEditor-Cmd'].concat(args).map(quote).join(' ') };
}

// Starts a process and delivers its output line by line. Batch files run through cmd.exe or bash.
function run(spec, onLine, holder) {
  return new Promise((resolve) => {
    let child;
    try {
      if (spec.script && process.platform === 'win32') {
        const line = '"' + [spec.cmd].concat(spec.args).map((a) => '"' + a + '"').join(' ') + '"';
        child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', line], { windowsVerbatimArguments: true, windowsHide: true, cwd: spec.cwd });
      } else if (spec.script) child = spawn('/bin/bash', [spec.cmd].concat(spec.args), { cwd: spec.cwd });
      else child = spawn(spec.cmd, spec.args, { windowsHide: true, cwd: spec.cwd });
    } catch (e) { onLine((T('Failed to start:') + ' ') + e.message); resolve({ code: -1, error: e.message }); return; }
    if (holder) holder.child = child;
    let buf = '';
    const feed = (chunk) => {
      buf += chunk.toString('utf8');
      const parts = buf.split(/\r?\n/); buf = parts.pop();
      for (const l of parts) onLine(l);
    };
    child.stdout.on('data', feed); child.stderr.on('data', feed);
    child.on('error', (e) => { onLine((T('Failed to start:') + ' ') + e.message); if (holder) holder.child = null; resolve({ code: -1, error: e.message }); });
    child.on('close', (code, signal) => { if (buf) onLine(buf); if (holder) holder.child = null; resolve({ code: code === null ? -1 : code, signal: signal || null }); });
  });
}

// Pending list: which renames have not been written permanently into which assets yet?
class Pending {
  constructor(file) { this.file = file; }
  load() { const j = readJson(this.file); return j && Array.isArray(j.items) ? j.items : []; }
  save(items) {
    if (!items.length) { try { fs.unlinkSync(this.file); } catch (e) { /* did not exist */ } return; }
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify({ items }, null, 2));
  }
  add(item) { const items = this.load(); items.push(item); this.save(items); }
}

module.exports = { findEngine, engineTools, engineVersion, isEngineRoot, editorTarget, packageName, buildCommand, resaveCommand, run, Pending };
