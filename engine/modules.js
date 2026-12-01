'use strict';
// Module renames. A module is the folder with a <Name>.Build.cs (in the editor: "C++ Classes/<Name>").
// Its name lives in many places that have to change together:
//   the folder, <Name>.Build.cs and its rules class, the <NAME>_API macro, IMPLEMENT_*MODULE(…),
//   the Modules list of the .uproject/.uplugin, ExtraModuleNames in *.Target.cs, dependencies in other
//   *.Build.cs files, include paths through the folder and every "/Script/<Name>" path in code and .ini files.
// Assets store "/Script/<Name>" as well; a package redirect keeps them loading.
const fs = require('fs');
const path = require('path');
const { T } = require('./i18n');
const { T: TK, F_INCLUDE } = require('./lexer');

const SKIP = new Set(['intermediate', 'binaries', 'saved', 'deriveddatacache', 'content', 'node_modules', '.git', '.vs', '.vscode', '.idea']);
const IMPLEMENT = new Set(['IMPLEMENT_PRIMARY_GAME_MODULE', 'IMPLEMENT_GAME_MODULE', 'IMPLEMENT_MODULE']);
const MODULE_CALLS = new Set(['LoadModuleChecked', 'GetModuleChecked', 'LoadModule', 'GetModule', 'GetModulePtr', 'LoadModulePtr',
  'IsModuleLoaded', 'UnloadModule', 'ModuleExists', 'LoadModuleWithFailureReason', 'AbandonModule', 'FindModule']);
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
// Well-known engine modules: a project module with one of these names cannot be built.
const ENGINE_MODULES = new Set(['core', 'coreuobject', 'engine', 'inputcore', 'slate', 'slatecore', 'umg', 'unrealed', 'projects', 'rendercore', 'rhi',
  'renderer', 'json', 'jsonutilities', 'http', 'sockets', 'networking', 'netcore', 'onlinesubsystem', 'onlinesubsystemutils', 'aimodule', 'navigationsystem',
  'gameplaytags', 'gameplaytasks', 'gameplayabilities', 'enhancedinput', 'niagara', 'physicscore', 'chaos', 'animgraphruntime', 'animgraph', 'moviescene',
  'levelsequence', 'mediaassets', 'applicationcore', 'developersettings', 'editorsubsystem', 'toolmenus', 'propertyeditor', 'kismet', 'blueprintgraph',
  'assetregistry', 'assettools', 'launch', 'paper2d', 'landscape', 'foliage', 'audiomixer', 'cinematiccamera', 'headmounteddisplay', 'enginesettings',
  'tracelog', 'coreonline', 'editorframework', 'editorstyle', 'leveleditor', 'mainframe', 'contentbrowser', 'unrealedmessages', 'analytics',
  'messaging', 'serialization', 'imagecore', 'imagewrapper', 'targetplatform', 'desktopplatform', 'gamefeatures', 'modulargameplay',
  'commonui', 'commoninput', 'commongame', 'statetreemodule', 'massentity', 'iris', 'iriscore', 'replicationgraph', 'proceduralmeshcomponent', 'geometrycore']);

const apiMacro = (name) => name.toUpperCase() + '_API';
const toPosix = (p) => p.split(path.sep).join('/');
const isIdCode = (c) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function findFiles(dir, test, depth, out) {
  let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return out; }
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) { if (depth > 0 && !SKIP.has(ent.name.toLowerCase()) && !ent.name.startsWith('.')) findFiles(full, test, depth - 1, out); }
    else if (ent.isFile() && test(ent.name)) out.push(full);
  }
  return out;
}

// The descriptor that owns a module: the nearest .uplugin above its folder, otherwise the project file.
function ownerDescriptor(P, mod) {
  let cur = path.dirname(mod.dir);
  for (let i = 0; i < 8; i++) {
    if (P.projectRoot && !P.isPlugin && cur === P.projectRoot) break;
    let names = []; try { names = fs.readdirSync(cur); } catch (e) { /* keep going */ }
    const hit = names.find((n) => /\.uplugin$/i.test(n));
    if (hit) return { file: path.join(cur, hit), dir: cur, plugin: hit.replace(/\.uplugin$/i, '') };
    const up = path.dirname(cur); if (up === cur) break; cur = up;
  }
  return P.projectFile ? { file: P.projectFile, dir: P.projectRoot, plugin: P.isPlugin ? P.projectName : null } : null;
}

// Every file outside the C++ sources that can mention a module of this project.
function projectAux(P) {
  // looked up on every keystroke while a name is validated: keep the listing for a moment (a rescan clears it)
  if (P.auxListing && Date.now() - P.auxListing.at < 4000) return P.auxListing.value;
  const rules = new Set(P.rules), descriptors = new Set(), inis = new Set();
  const isRules = (n) => /\.(Build|Target)\.cs$/i.test(n);
  if (P.projectRoot) {
    for (const sub of ['Source', 'Plugins']) findFiles(path.join(P.projectRoot, sub), isRules, 8, []).forEach((f) => rules.add(f));
    if (P.projectFile) descriptors.add(P.projectFile);
    findFiles(path.join(P.projectRoot, 'Plugins'), (n) => /\.uplugin$/i.test(n), 4, []).forEach((f) => descriptors.add(f));
    findFiles(path.join(P.projectRoot, 'Config'), (n) => /\.ini$/i.test(n), 3, []).forEach((f) => inis.add(f));
    for (const d of descriptors) if (/\.uplugin$/i.test(d)) findFiles(path.join(path.dirname(d), 'Config'), (n) => /\.ini$/i.test(n), 2, []).forEach((f) => inis.add(f));
  }
  for (const m of P.modules) { const o = ownerDescriptor(P, m); if (o) descriptors.add(o.file); }
  const value = { rules: Array.from(rules).sort(), descriptors: Array.from(descriptors).sort(), inis: Array.from(inis).sort() };
  P.auxListing = { at: Date.now(), value };
  return value;
}

function moduleSymbol(P, name) {
  const mod = P.modules.find((m) => m.name === name) || P.modules.find((m) => m.name.toLowerCase() === String(name).toLowerCase());
  if (!mod) return null;
  return {
    id: 'mod:' + mod.name, kind: 'module', name: mod.name, owner: null, decls: [], rootDecl: null, macro: null, declared: true,
    variants: [{ text: mod.name, make: (n) => n }], module: mod,
  };
}

// Clicking MYGAME_API or the module name inside IMPLEMENT_*MODULE(…) selects the module.
function moduleSymbolAt(P, file, i) {
  if (!P.modules.length || file.aux) return null;
  const tok = file.tok, word = tok.text.slice(tok.starts[i], tok.ends[i]);
  if (/_API$/.test(word)) {
    const mod = P.modules.find((m) => apiMacro(m.name) === word);
    return mod ? moduleSymbol(P, mod.name) : null;
  }
  const mod = P.modules.find((m) => m.name === word);
  if (!mod) return null;
  for (const r of implementRanges(tok)) if (i > r.open && i < r.close) return moduleSymbol(P, mod.name);
  return null;
}

function implementRanges(tok) {
  const out = [], text = tok.text;
  for (let i = 0; i < tok.n; i++) {
    if (tok.types[i] !== TK.ID || !IMPLEMENT.has(text.slice(tok.starts[i], tok.ends[i]))) continue;
    if (i + 1 >= tok.n || text.charCodeAt(tok.starts[i + 1]) !== 40) continue;
    let depth = 0, j = i + 1;
    for (; j < tok.n; j++) {
      if (tok.types[j] !== TK.P) continue;
      const c = text.slice(tok.starts[j], tok.ends[j]);
      if (c === '(') depth++; else if (c === ')') { depth--; if (depth === 0) break; }
    }
    out.push({ open: i + 1, close: j });
  }
  return out;
}

// Inner range of a string token (without prefix and quotes).
function strInner(tok, i) {
  const s = tok.starts[i], e = tok.ends[i], text = tok.text;
  const q = text.indexOf('"', s);
  if (q < 0 || q >= e - 1 || text.charCodeAt(e - 1) !== 34) return null;
  return { s: q + 1, e: e - 1, text: text.slice(q + 1, e - 1) };
}

// Module references inside the "Modules" list of a .uproject / .uplugin: "Name" and "AdditionalDependencies".
function descriptorRefs(text, name) {
  const hits = [];
  const re = /"Modules"\s*:\s*\[/g; let m;
  while ((m = re.exec(text))) {
    let i = m.index + m[0].length, depth = 1, lastKey = null;
    while (i < text.length && depth > 0) {
      const c = text[i];
      if (c === '"') {
        let e = i + 1;
        while (e < text.length && text[e] !== '"') e += text[e] === '\\' ? 2 : 1;
        const val = text.slice(i + 1, e);
        let k = e + 1; while (k < text.length && /\s/.test(text[k])) k++;
        if (text[k] === ':') lastKey = val;
        else if (val === name && (lastKey === 'Name' || lastKey === 'AdditionalDependencies')) hits.push({ s: i + 1, e, dep: lastKey !== 'Name' });
        i = e + 1; continue;
      }
      if (c === '[') depth++; else if (c === ']') depth--;
      i++;
    }
    re.lastIndex = i;
  }
  return hits;
}

function analyzeModule(P, sym) {
  const { lineInfo, stringContext } = require('./analyze');
  const mod = sym.module, name = sym.name, api = apiMacro(name);
  const occs = [], seen = new Set();
  const same = { text: name, make: (n) => n };
  const push = (file, s, e, level, reason, role, extra) => {
    const id = file.id + ':' + s;
    if (seen.has(id)) return; seen.add(id);
    const li = lineInfo(file, s);
    occs.push(Object.assign({
      id, fileId: file.id, rel: file.rel, start: s, end: e, line: li.line, col: li.col, lineText: li.lineText,
      category: 'code', level, reason, role, checked: level === 'certain' || level === 'likely', variant: same,
    }, extra || {}));
  };
  const aux = projectAux(P);
  const owner = ownerDescriptor(P, mod);
  const segRe = new RegExp('(^|[\\\\/])' + escRe(name) + '(?=[\\\\/])', 'g');
  const scriptRe = new RegExp('/Script/' + escRe(name) + '(?![A-Za-z0-9_])', 'g');

  // 1. the module's own Build.cs: folder, file name, rules class
  const build = P.loadAux(mod.buildFile);
  if (build) {
    occs.push({
      id: 'dir:' + build.id, fileId: build.id, rel: build.rel, start: 0, end: 0, line: 1, col: 0, lineText: mod.rel || mod.dir,
      category: 'dir', level: 'certain', reason: T('The module folder is renamed'), role: T('Folder'), checked: true, title: (mod.rel || path.basename(mod.dir)) + '/',
      dirAbs: mod.dir, variant: same,
    });
    occs.push({
      id: 'file:' + build.id, fileId: build.id, rel: build.rel, start: 0, end: 0, line: 1, col: 0, lineText: build.rel,
      category: 'file', level: 'certain', reason: T('UnrealBuildTool finds the module through this file name'), role: '.Build.cs', checked: true, locked: true,
      title: build.name, fileTo: (n) => n + '.Build.cs', variant: same,
    });
  }

  // 2. build and target rules: rules class, dependencies, target module lists
  for (const abs of aux.rules) {
    const f = P.loadAux(abs); if (!f) continue;
    const tok = f.tok, text = tok.text, own = abs === mod.buildFile, isTarget = /\.Target\.cs$/i.test(abs);
    for (let i = 0; i < tok.n; i++) {
      const s = tok.starts[i], e = tok.ends[i];
      if (tok.types[i] === TK.ID && own && text.slice(s, e) === name) {
        const prev = i > 0 ? text.slice(tok.starts[i - 1], tok.ends[i - 1]) : '';
        const next = i + 1 < tok.n ? text.slice(tok.starts[i + 1], tok.ends[i + 1]) : '';
        if (prev === 'class') push(f, s, e, 'certain', T('Rules class – its name has to match the file name'), T('Rules class'), { locked: true });
        else if (next === '(') push(f, s, e, 'certain', T('Constructor of the rules class'), T('Rules class'), { locked: true });
        else push(f, s, e, 'likely', T('Reference to the rules class'), T('Rules class'));
      } else if (tok.types[i] === TK.STR) {
        const inner = strInner(tok, i); if (!inner) continue;
        if (inner.text === name) push(f, inner.s, inner.e, 'certain', isTarget ? T('Module listed in this build target') : T('Dependency on the module'), isTarget ? T('Target') : T('Dependency'));
        else { segRe.lastIndex = 0; let m; while ((m = segRe.exec(inner.text))) { const at = inner.s + m.index + m[1].length; push(f, at, at + name.length, 'likely', T('Path through the module folder'), T('Path')); } }
      }
    }
  }

  // 3. project and plugin descriptors
  for (const abs of aux.descriptors) {
    const f = P.loadAux(abs); if (!f) continue;
    for (const h of descriptorRefs(f.tok.text, name)) {
      if (h.dep) push(f, h.s, h.e, 'certain', T('Listed as an additional dependency of another module'), T('Dependency'));
      else push(f, h.s, h.e, 'certain', T('Module entry in the descriptor – Unreal loads the module by this name'), T('Module entry'), { locked: !!owner && owner.file === abs });
    }
  }

  // 4. files named after the module (MyGame.h / MyGame.cpp) and their #include lines
  const Files = require('./files');
  const fsym = Files.fileSymbol(P, name);
  if (fsym && fsym.files.some((f) => f.abs.startsWith(mod.dir + path.sep))) {
    for (const o of Files.analyzeFile(P, fsym)) { if (seen.has(o.id)) continue; seen.add(o.id); occs.push(o); }
  }

  // 5. C++ sources
  for (const f of P.files) {
    const tok = f.tok, text = tok.text;
    if (text.indexOf(name) < 0 && text.indexOf(api) < 0) continue;
    const ranges = implementRanges(tok);
    const inImpl = (i) => ranges.some((r) => i > r.open && i < r.close);
    for (let i = 0; i < tok.n; i++) {
      const ty = tok.types[i], s = tok.starts[i], e = tok.ends[i];
      if (ty === TK.ID) {
        const w = text.slice(s, e);
        if (w === api) push(f, s, e, 'certain', T('Export macro that UnrealBuildTool derives from the module name'), T('API macro'), { variant: { text: api, make: apiMacro } });
        else if (w === name && inImpl(i)) push(f, s, e, 'certain', T('Module name in the IMPLEMENT_…_MODULE macro'), T('Module'));
      } else if (ty === TK.STR && (tok.flags[i] & F_INCLUDE)) {
        const inc = tok.includes.find((x) => x.tok === i); if (!inc) continue;
        segRe.lastIndex = 0; let m;
        while ((m = segRe.exec(inc.path))) { const at = inc.start + m.index + m[1].length; push(f, at, at + name.length, 'certain', T('Include path through the module folder'), T('Include')); }
      } else if (ty === TK.STR) {
        const inner = strInner(tok, i); if (!inner) continue;
        if (inner.text === name) {
          if (inImpl(i)) push(f, inner.s, inner.e, 'possible', T('Game name argument of the macro – deprecated and not tied to the module name'), T('Text'));
          else if (MODULE_CALLS.has(stringContext(f, i) || '')) push(f, inner.s, inner.e, 'certain', T('Module looked up by its name'), T('Module name'));
          else push(f, inner.s, inner.e, 'possible', T('Same text – it cannot be told whether the module is meant'), T('Text'));
          continue;
        }
        scriptRe.lastIndex = 0; let m;
        while ((m = scriptRe.exec(inner.text))) { const at = inner.s + m.index + 8; push(f, at, at + name.length, 'certain', T('Script path of the module as Unreal stores it'), T('Script path')); }
      }
    }
  }

  // 6. .ini files: /Script/<Module> in section names, class paths and redirects
  for (const abs of aux.inis) {
    const f = P.loadAux(abs); if (!f) continue;
    const text = f.tok.text;
    scriptRe.lastIndex = 0; let m;
    while ((m = scriptRe.exec(text))) {
      const ls = text.lastIndexOf('\n', m.index) + 1, before = text.slice(ls, m.index);
      if (/^\s*[;#]/.test(before)) continue; // comment line
      const at = m.index + 8;
      if (/Old(Game)?Name\s*=\s*"?[^",)]*$/i.test(before)) push(f, at, at + name.length, 'excluded', T('Old side of an existing redirect – it has to keep the old name'), T('Config'));
      else push(f, at, at + name.length, 'certain', /^\s*\[[^\]]*$/.test(before) ? T('Config section of a class in this module') : T('Script path in the configuration'), T('Config'));
    }
  }
  return occs;
}

function allModuleNames(P) {
  const names = new Map(); // lower -> name
  for (const abs of projectAux(P).rules) if (/\.Build\.cs$/i.test(abs)) { const n = path.basename(abs).replace(/\.Build\.cs$/i, ''); names.set(n.toLowerCase(), n); }
  return names;
}

function validateModuleName(P, sym, name) {
  const msgs = [];
  const err = (text) => msgs.push({ level: 'error', text });
  const done = () => ({ ok: !msgs.some((m) => m.level === 'error'), messages: msgs });
  if (!name) { msgs.push({ level: 'error', text: T('Enter a new module name.'), quiet: true }); return done(); }
  if (name === sym.name) { msgs.push({ level: 'error', text: T('The new name is the same as the old one.'), quiet: true }); return done(); }
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) { err(T('A module name may only contain letters, digits and underscores and has to start with a letter – it becomes a C# class, a C++ macro and a folder.')); return done(); }
  if (RESERVED.test(name)) { err(T('This name is reserved by Windows and cannot be used for a folder.')); return done(); }
  if (ENGINE_MODULES.has(name.toLowerCase())) { err(T('{0} is the name of an engine module. A project module with this name cannot be built.', name)); return done(); }
  const caseOnly = name.toLowerCase() === sym.name.toLowerCase();
  const others = allModuleNames(P);
  if (!caseOnly && others.has(name.toLowerCase())) { err(T('The project already has a module called {0}. Module names have to be unique across the project and its plugins.', others.get(name.toLowerCase()))); return done(); }
  const target = path.join(path.dirname(sym.module.dir), name);
  if (!caseOnly && fs.existsSync(target)) { err(T('The folder {0} already exists.', toPosix(path.relative(P.root, target)) || name)); return done(); }
  if (caseOnly) msgs.push({ level: 'info', text: T('Only the letter case changes. Version control on Windows and macOS sometimes misses such renames.') });
  if (!/^[A-Z]/.test(name)) msgs.push({ level: 'warn', text: T('Unreal convention: module names in PascalCase, for example MyGame or MyGameEditor.') });
  if (name.length > 40) msgs.push({ level: 'warn', text: T('Very long module name. It is part of many paths, and Unreal projects quickly hit the Windows path length limit.') });
  return done();
}

function moduleBlock(P, sym) {
  const mod = sym.module;
  if (!mod.inRoot) return T('To rename the module {0}, open the folder above it ({1}). The module folder itself is renamed, so it has to lie inside the opened folder.', mod.name, path.dirname(mod.dir));
  if (!fs.existsSync(mod.buildFile)) return T('{0}.Build.cs no longer exists. Please rescan.', mod.name);
  return null;
}

function moduleFacts(P, sym) {
  const facts = [
    { tone: 'bp', text: T('Assets store the module as /Script/{0}. Every Blueprint that derives from a class of this module, and every asset that uses one of its structs or enums, contains this path.', sym.name) },
    { tone: 'warn', text: T('Without a package redirect these assets can no longer find their C++ classes. One redirect line covers all classes, structs and enums of the module.') },
    { tone: 'warn', text: T('Afterwards: close the editor and your IDE, delete the folders Binaries and Intermediate, regenerate the project files and compile.') },
  ];
  return facts;
}

function moduleNotes(P, sym) {
  const notes = [T('Renamed together: the folder, {0}.Build.cs with its rules class, the macro {1}, the module entry in the project file, build targets, dependencies of other modules and all /Script/{0} paths.', sym.name, apiMacro(sym.name))];
  notes.push(T('The project file (.uproject) and the build targets keep their names – only the module changes.'));
  const related = [];
  const lower = sym.name.toLowerCase();
  for (const key of P.types.keys()) if (key.toLowerCase().includes(lower) && key.length <= sym.name.length + 12 && /^(F|I)?.*(Module|GameModule|ModuleImpl)$/.test(key)) related.push(key);
  for (const key of P.globals.keys()) if (new RegExp('^Log' + escRe(sym.name) + '$', 'i').test(key)) related.push(key);
  for (const f of P.files) { const m = new RegExp('\\b(Log' + escRe(sym.name) + ')\\b').exec(f.text); if (m && !related.includes(m[1])) related.push(m[1]); }
  if (related.length) notes.push(T('These names contain the module name but are symbols of their own and stay as they are: {0}. Rename them afterwards if you like.', related.slice(0, 5).join(', ')));
  return notes;
}

function moduleRedirect(P, sym, newName) {
  const owner = ownerDescriptor(P, sym.module);
  let iniPath = null;
  if (owner && owner.plugin) iniPath = path.join(owner.dir, 'Config', 'Default' + owner.plugin + '.ini');
  else if (P.projectRoot) iniPath = path.join(P.projectRoot, 'Config', 'DefaultEngine.ini');
  return {
    type: 'PackageRedirects', module: sym.name, iniPath, note: T('One line for the whole module: every /Script/{0} path in assets is read as /Script/{1}.', sym.name, newName),
    line: '+PackageRedirects=(OldName="/Script/' + sym.name + '",NewName="/Script/' + newName + '")',
  };
}

const moduleAssetQuery = (sym) => ({ names: ['/Script/' + sym.name], owners: [], script: null, weak: [], exact: true });

function moduleVerdict(exp, scan) {
  if (!scan) return { level: 'pending', title: T('The module name is stored in assets'), text: T('The asset check shows how many assets refer to this module.') };
  if (!scan.available) return { level: 'likely', title: T('The module name is stored in assets, usage could not be checked'), text: T('No Content folder was found. Choose a folder inside an Unreal project (.uproject) so the assets can be checked.') };
  const n = scan.hits.length;
  if (n) return { level: 'certain', title: n === 1 ? T('1 asset refers to this module') : T('{0} assets refer to this module', n), text: T('Their name tables contain the script path of the module. With the package redirect the editor finds the classes under the new module name.') };
  return { level: 'clear', title: T('No asset refers to this module'), text: scan.total + (' ' + T('assets checked. None of them contains the script path of the module.')) };
}

// Where the module is declared, for "jump to declaration"
function moduleDecl(P, sym) {
  const f = P.loadAux(sym.module.buildFile);
  if (!f) return null;
  const m = new RegExp('\\bclass\\s+(' + escRe(sym.name) + ')\\b').exec(f.tok.text);
  return { file: f, offset: m ? m.index + m[0].length - sym.name.length : 0 };
}

module.exports = {
  moduleSymbol, moduleSymbolAt, analyzeModule, validateModuleName, moduleBlock, moduleFacts, moduleNotes, moduleRedirect,
  moduleAssetQuery, moduleVerdict, moduleDecl, apiMacro, descriptorRefs,
};
