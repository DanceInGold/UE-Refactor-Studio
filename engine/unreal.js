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

const platName = () => (process.platform === 'win32' ? 'Win64' : process.platform === 'darwin' ? 'Mac' : 'Linux');

function engineTools(root) {
  const plat = platName();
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

// The editor's log goes to a file of our own as well (-abslog): on macOS and Linux the editor does not
// reliably print it to stdout, and the file is what tells why a run failed.
const resaveLogFile = (P) => path.join(P.projectRoot, 'Saved', 'UERefactorStudio', 'Logs', 'ResavePackages.log');

function resaveCommand(P, eng, tools, assetsAbs, opts) {
  const pkgs = assetsAbs.map((a) => packageName(P, a)).filter(Boolean);
  const logFile = resaveLogFile(P);
  const args = [P.projectFile, '-run=ResavePackages'].concat(pkgs.map((p) => '-Package=' + p),
    ['-IgnoreChangelist', '-NoShaderCompile', '-unattended', '-nopause', '-nosplash', '-stdout', '-forcelogflush', '-abslog=' + logFile]);
  if (opts && opts.autoCheckout) args.push('-AutoCheckOut');
  return { cmd: tools.editorCmd, args, script: false, packages: pkgs, tailFile: logFile, display: [tools.editorCmd || 'UnrealEditor-Cmd'].concat(args).map(quote).join(' ') };
}

// ---------------------------------------------------------------------------------------------
// Is the compiled project up to date? The editor loads the binaries in <Project>/Binaries. If they are
// missing it quits at once; if they are older than the sources it runs the code from before the rename,
// where the new names do not exist yet – resaving assets in that state would be wrong.
const EDITOR_MODULE = /^(Runtime|RuntimeNoCommandlet|RuntimeAndProgram|Developer|DeveloperTool|Editor|EditorNoCommandlet|EditorAndProgram|UncookedOnly)$/i;

function buildState(P, engineRoot) {
  if (!P.projectFile || P.isPlugin) return { state: 'unknown' };
  const up = readJson(P.projectFile) || {};
  const mods = (up.Modules || []).filter((m) => m && m.Name && (!m.Type || EDITOR_MODULE.test(m.Type))).map((m) => m.Name);
  if (!mods.length) return { state: 'ok', modules: [] };
  const plat = platName();
  const bin = path.join(P.projectRoot, 'Binaries', plat);
  const ext = process.platform === 'win32' ? '.dll' : process.platform === 'darwin' ? '.dylib' : '.so';
  const manifest = ['UnrealEditor.modules', 'UE4Editor.modules'].map((n) => readJson(path.join(bin, n))).find(Boolean) || null;
  const missing = [], built = [];
  // when the sources were last touched (all scanned files and build rules)
  const times = new Map(); let sourcesAt = 0;
  for (const abs of P.files.map((f) => f.abs).concat(P.rules || [])) { try { const t = fs.statSync(abs).mtimeMs; times.set(abs, t); if (t > sourcesAt) sourcesAt = t; } catch (e) { /* gone */ } }
  for (const name of mods) {
    const cands = [];
    if (manifest && manifest.Modules && manifest.Modules[name]) cands.push(manifest.Modules[name]);
    for (const pre of ['UnrealEditor-', 'libUnrealEditor-', 'UE4Editor-', 'libUE4Editor-']) cands.push(pre + name + ext);
    const hit = cands.map((c) => path.join(bin, c)).find(exists);
    if (!hit) missing.push(name); else built.push({ name, file: hit, mtime: fs.statSync(hit).mtimeMs });
  }
  const binRel = 'Binaries/' + plat;
  if (missing.length) return { state: 'missing', modules: mods, missing, binRel, sourcesAt };
  if (manifest && manifest.BuildId && engineRoot) { // built against another engine build
    const em = ['UnrealEditor.modules', 'UE4Editor.modules'].map((n) => readJson(path.join(engineRoot, 'Engine', 'Binaries', plat, n))).find(Boolean);
    if (em && em.BuildId && em.BuildId !== manifest.BuildId) return { state: 'missing', modules: mods, missing: [], otherEngine: true, binRel, sourcesAt };
  }
  for (const b of built) {
    const mod = (P.modules || []).find((m) => m.name === b.name);
    if (!mod) continue;
    const pre = mod.dir + path.sep;
    let newest = null;
    for (const [abs, t] of times) if (abs.startsWith(pre) && (!newest || t > newest.mtime)) newest = { abs, mtime: t };
    if (newest && newest.mtime > b.mtime + 2000) {
      return { state: 'stale', modules: mods, module: b.name, file: path.relative(P.projectRoot, newest.abs).split(path.sep).join('/'), changedAt: newest.mtime, builtAt: b.mtime, binRel, sourcesAt };
    }
  }
  return { state: 'ok', modules: mods, builtAt: built.length ? Math.min.apply(null, built.map((b) => b.mtime)) : null, binRel };
}

// ---------------------------------------------------------------------------------------------
// Reads a finished run's log and says in plain words what went wrong.
const LOG_LINE = /^(\[[\d.\-:]+\]\[\s*\d+\])?Log[A-Za-z0-9_]+: /;

function diagnose(step, text, code) {
  const lines = String(text || '').split(/\r?\n/);
  const causes = [];
  const add = (key, msg) => { if (!causes.some((c) => c.key === key)) causes.push({ key, text: msg }); };
  const has = (re) => lines.some((l) => re.test(l));
  if (step === 'resave') {
    if (has(/missing or built with a different engine version|Incompatible or missing module|Engine modules are out of date|could not be compiled\. Try rebuilding|module .* could not be (loaded|found)/i)) {
      add('build', T('The compiled project is missing or does not match the sources, so the editor refused to start. Compile the project, then resave again.'));
    }
    if (has(/Failed to load .*\.(dylib|dll|so)|dlopen\(|image not found|Library not loaded/i)) add('build', T('A module library could not be loaded. Compile the project, then resave again.'));
    if (has(/Failed to open descriptor file|Couldn't find (the )?project|\.uproject.* (not found|does not exist)/i)) add('project', T('The editor could not open the project file.'));
    if (has(/Assertion failed|Fatal error|Unhandled Exception|EXC_BAD_ACCESS|SIGSEGV|Critical error/i)) add('crash', T('The editor crashed while loading or saving. Nothing is lost: the assets were backed up before saving and can be restored under “Backups”.'));
    if (has(/is read-only|read only|could not be checked out|Unable to check ?out|Error saving '|Failed to save|Can't save|couldn't be saved/i)) add('write', T('An asset could not be written – it is read-only or locked. Close the editor, check the file out in source control or tick “Check out files automatically”.'));
    if (has(/LogBlueprint: Error|\[Compiler\]|failed to compile|Can't find file for asset|VerifyImport: Failed|Failed to find object|Unknown (structure|property|function)|missing (parent )?class/i)) {
      add('refs', T('An asset refers to something Unreal no longer finds under this name – a Blueprint may not compile. Open it in the editor to see which node is affected; the redirect stays in place meanwhile.'));
    }
    if (has(/Can't find .*commandlet|Failed to find commandlet|Unknown commandlet/i)) add('cmd', T('This engine does not know the ResavePackages commandlet.'));
  } else {
    if (has(/xcode-select|No (valid )?Xcode|Xcode.*(not found|not installed|license)|xcrun: error/i)) add('xcode', T('Xcode is missing or not set up. Install Xcode, open it once to accept the license, then compile again.'));
    if (has(/dotnet.*(not found|No such file)|Mono.*not found|No usable version of libssl|\.NET (SDK|runtime).*(not|missing)/i)) add('dotnet', T('The build tools of the engine could not start (.NET is missing). Run the engine setup once or compile in your IDE.'));
    if (has(/is in use|being used by another process|LNK1104|cannot open output file|Unable to delete|Text file busy|Live Coding/i)) add('locked', T('A library could not be replaced because it is in use. Close the Unreal Editor (Live Coding counts as well) and compile again.'));
    if (has(/unique build environment|not a valid platform to build|Couldn't find target rules file|No target name was specified/i)) add('target', T('UnrealBuildTool did not accept the build target. Compile the project in your IDE instead.'));
    if (has(/error[ :]|: error |\berror C\d+|undeclared identifier|no member named|unknown type name|is not a member of/i)) add('compile', T('The code does not compile. The first errors are listed below; fix them or undo the rename, then compile again.'));
  }
  // the most telling lines of the log
  const errRe = step === 'build' ? /(\berror\b[ :]|: error |fatal error|Undefined symbols|ld: |LNK\d+)/i : /(: Error: |: Fatal: |Fatal error|Assertion failed|Incompatible or missing module|\[Compiler\].*[Ee]rror)/;
  const errors = [];
  for (const l of lines) {
    if (!errRe.test(l) || /\b0 error|warnings? and 0 errors|Error: 0\b|-WarningsAsErrors/i.test(l)) continue;
    const clean = l.replace(/^\[[\d.\-:]+\]\[\s*\d+\]/, '').trim();
    if (clean && !errors.includes(clean)) errors.push(clean);
    if (errors.length >= 8) break;
  }
  const sawEditorLog = lines.some((l) => LOG_LINE.test(l));
  if (code !== 0 && !causes.length && !errors.length) {
    if (step === 'resave' && !sawEditorLog) add('silent', T('The editor quit right after starting and wrote no log. The usual reason: the project has not been compiled since the last change, or its binaries were deleted. Compile the project, then resave again.'));
    else add('unknown', step === 'build' ? T('The build ended with an error that is not recognised here. The log below has the details.') : T('The editor ended with an error that is not recognised here. The log below has the details.'));
  }
  return { causes: causes.map((c) => c.text), errors };
}

function readLog(file, maxBytes) {
  try {
    const st = fs.statSync(file); const len = Math.min(st.size, maxBytes || 4 * 1024 * 1024);
    const buf = Buffer.alloc(len); const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, buf, 0, len, st.size - len); } finally { fs.closeSync(fd); }
    if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) return buf.slice(2).toString('utf16le');
    return buf.toString('utf8').replace(/^\uFEFF/, '');
  } catch (e) { return ''; }
}

// Starts a process and delivers its output line by line. Batch files run through cmd.exe or bash.
// spec.tailFile: a log file the process writes. If the process does not print its log to stdout
// (macOS, Linux), the lines are taken from this file while it grows.
function run(spec, onLine, holder) {
  return new Promise((resolve) => {
    if (spec.tailFile) { try { fs.mkdirSync(path.dirname(spec.tailFile), { recursive: true }); fs.rmSync(spec.tailFile, { force: true }); } catch (e) { /* the editor will create it */ } }
    let stdoutLog = 0, tailPos = 0, tailBuf = '', tailMode = spec.tailFile ? 'wait' : 'off', tailSince = 0, tailUtf16 = null;
    const held = [];
    const pollTail = (final) => {
      if (tailMode === 'off') return;
      let chunk = null;
      try {
        const st = fs.statSync(spec.tailFile);
        if (st.size > tailPos) {
          const fd = fs.openSync(spec.tailFile, 'r');
          try { chunk = Buffer.alloc(st.size - tailPos); fs.readSync(fd, chunk, 0, chunk.length, tailPos); } finally { fs.closeSync(fd); }
          tailPos = st.size;
        }
      } catch (e) { /* not there yet */ }
      if (chunk && chunk.length) {
        if (tailUtf16 === null) { tailUtf16 = chunk.length >= 2 && chunk[0] === 0xFF && chunk[1] === 0xFE; if (tailUtf16) chunk = chunk.slice(2); }
        tailBuf += tailUtf16 ? chunk.toString('utf16le') : chunk.toString('utf8').replace(/^\uFEFF/, '');
        const parts = tailBuf.split(/\r?\n/); tailBuf = parts.pop();
        if (!tailSince) tailSince = Date.now();
        for (const l of parts) { if (tailMode === 'file') onLine(l); else held.push(l); }
      }
      if (tailMode === 'wait') {
        if (stdoutLog > 0) { tailMode = 'off'; held.length = 0; } // stdout carries the log already
        else if (final || (tailSince && Date.now() - tailSince > 1500)) { tailMode = 'file'; for (const l of held) onLine(l); held.length = 0; }
      }
      if (final && tailMode === 'file' && tailBuf) { onLine(tailBuf); tailBuf = ''; }
    };
    const timer = spec.tailFile ? setInterval(() => pollTail(false), 400) : null;
    const finish = (result) => { if (timer) clearInterval(timer); pollTail(true); if (holder) holder.child = null; resolve(result); };
    let child;
    try {
      if (spec.script && process.platform === 'win32') {
        const line = '"' + [spec.cmd].concat(spec.args).map((a) => '"' + a + '"').join(' ') + '"';
        child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', line], { windowsVerbatimArguments: true, windowsHide: true, cwd: spec.cwd });
      } else if (spec.script) child = spawn('/bin/bash', [spec.cmd].concat(spec.args), { cwd: spec.cwd });
      else child = spawn(spec.cmd, spec.args, { windowsHide: true, cwd: spec.cwd });
    } catch (e) { onLine((T('Failed to start:') + ' ') + e.message); finish({ code: -1, error: e.message }); return; }
    if (holder) holder.child = child;
    let buf = '', done = false;
    const feed = (chunk) => {
      buf += chunk.toString('utf8');
      const parts = buf.split(/\r?\n/); buf = parts.pop();
      for (const l of parts) { if (LOG_LINE.test(l)) stdoutLog++; onLine(l); }
    };
    child.stdout.on('data', feed); child.stderr.on('data', feed);
    child.on('error', (e) => { if (done) return; done = true; onLine((T('Failed to start:') + ' ') + e.message); finish({ code: -1, error: e.message }); });
    child.on('close', (code, signal) => { if (done) return; done = true; if (buf) onLine(buf); finish({ code: code === null ? -1 : code, signal: signal || null }); });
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

module.exports = { findEngine, engineTools, engineVersion, isEngineRoot, editorTarget, packageName, buildCommand, resaveCommand, resaveLogFile, buildState, diagnose, readLog, platName, run, Pending };
