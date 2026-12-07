'use strict';
// Facade between UI and engine. Everything returned is plain data (JSON-safe),
// so the same interface works over Electron IPC and over the test server.
const I18N = require('./i18n');
const { T } = I18N;
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { T: TK, F_PP, F_INACTIVE, lineOf } = require('./lexer');
const { UMACROS, BUILTIN } = require('./parser');
const { Project } = require('./project');
const A = require('./analyze');
const { validateName, renameBlock } = require('./rules');
const BP = require('./blueprint');
const { AssetIndex } = require('./assets');
const { Backups } = require('./backup');
const { buildPlan, previewPlan, applyPlan } = require('./rename');
const { decode, encode, writeAtomic } = require('./textio');
const Values = require('./values');
const U = require('./unreal');
const Files = require('./files');
const Modules = require('./modules');
const Batch = require('./batch');

const KIND_LABEL = {
  class: 'Class', struct: 'Struct', interface: 'Interface', enum: 'Enum', enumValue: 'Enum value', function: 'Function',
  variable: 'Variable', delegate: 'Delegate', typedef: 'Typ-Alias', macro: 'Macro', namespace: 'Namespace',
  global: 'Global variable', freeFunction: 'Free function', param: 'Parameter', local: 'Local variable', unknown: 'Unknown', value: 'Value', file: 'File',
  module: 'Module',
};
const UE_TYPES = new Set(['FString', 'FName', 'FText', 'FVector', 'FRotator', 'FTransform', 'FQuat', 'FColor', 'FLinearColor',
  'TArray', 'TMap', 'TSet', 'TObjectPtr', 'TSubclassOf', 'TWeakObjectPtr', 'TSharedPtr', 'TSharedRef', 'TUniquePtr', 'TOptional',
  'TFunction', 'TEnumAsByte', 'TSoftObjectPtr', 'TSoftClassPtr', 'TScriptInterface']);
const HL = { plain: 0, kw: 1, type: 2, fn: 3, macro: 4, num: 5, str: 6, comment: 7, pp: 8, umacro: 9, dim: 10, val: 11, inc: 12 };

function createApi(env) {
  const state = { project: null, assets: new AssetIndex(), backups: null, cache: new Map(), settings: null, tool: { child: null, log: [] }, builtOk: new Map(), batch: null };
  const pendingFor = (P) => (P.projectRoot && !P.isPlugin ? new U.Pending(path.join(P.projectRoot, 'Saved', 'UERefactorStudio', 'pending.json')) : null);
  const settingsFile = path.join(env.userDataDir, 'settings.json');
  const emit = (name, payload) => { try { if (env.emit) env.emit(name, payload); } catch (e) { /* window closed */ } };

  function loadSettings() {
    if (state.settings) return state.settings;
    try { state.settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8')); } catch (e) { state.settings = {}; }
    if (!Array.isArray(state.settings.recent)) state.settings.recent = [];
    // UI language: stored choice, otherwise the system locale (German or English)
    if (!I18N.languages.includes(state.settings.lang)) state.settings.lang = /^de/i.test(env.locale || '') ? 'de' : 'en';
    I18N.setLang(state.settings.lang);
    return state.settings;
  }
  function saveSettings() {
    try { fs.mkdirSync(env.userDataDir, { recursive: true }); fs.writeFileSync(settingsFile, JSON.stringify(state.settings, null, 2)); } catch (e) { /* not critical */ }
  }
  const need = () => { if (!state.project) throw new Error(T('No folder is open.')); return state.project; };

  function backupDirFor(P) {
    if (P.projectRoot) return path.join(P.projectRoot, 'Saved', 'UERefactorStudio', 'Backups');
    const h = crypto.createHash('sha1').update(P.root).digest('hex').slice(0, 10);
    return path.join(env.userDataDir, 'Backups', path.basename(P.root) + '-' + h);
  }

  function summary(P) {
    const symbols = [];
    const pushSym = (file, rec, kind, owner) => {
      if (rec.k < 0) return;
      symbols.push({ name: rec.name, kind, owner: owner || null, fileId: file.id, offset: file.V.start(rec.k), ue: !!rec.macro });
    };
    let nClass = 0, nFn = 0, nVar = 0;
    for (const f of P.files) {
      const m = f.model;
      for (const c of m.classes) { pushSym(f, c, c.kind, null); nClass++; }
      for (const e of m.enums) { if (e.k >= 0) pushSym(f, e, 'enum', null); for (const v of e.values) pushSym(f, v, 'enumValue', e.nsAlias || e.name); }
      for (const d of m.delegates) pushSym(f, d, 'delegate', null);
      for (const fn of m.functions) {
        if (fn.isCtor || fn.isDtor || fn.isOperator) continue;
        nFn++;
        if (fn.owner && !fn.inClass && P.classes.has(fn.owner) && P.declares(fn.owner, fn.name)) continue; // definition of a known declaration
        pushSym(f, fn, fn.owner ? 'function' : 'freeFunction', fn.owner);
      }
      for (const v of m.variables) { pushSym(f, v, v.owner ? 'variable' : 'global', v.owner); nVar++; }
      for (const d of f.tok.defines) symbols.push({ name: d.name, kind: 'macro', owner: null, fileId: f.id, offset: f.tok.starts[d.tok], ue: false });
    }
    const modules = P.modules.map((m) => ({ name: m.name, rel: m.rel, inRoot: m.inRoot }));
    for (const m of modules) symbols.push({ name: m.name, kind: 'module', owner: null, fileId: null, offset: 0, ue: false });
    const pend = pendingFor(P);
    return {
      bp: { available: !!pend, pending: pend ? pend.load().length : 0 },
      root: P.root, name: P.projectName, projectRoot: P.projectRoot, projectFile: P.projectFile, isPlugin: P.isPlugin, modules,
      contentDirs: P.contentDirs(), backupDir: state.backups.dir, sep: path.sep,
      stats: { files: P.files.length, classes: nClass, functions: nFn, variables: nVar, ms: P.scanMs, lines: P.files.reduce((n, f) => n + f.tok.lineStarts.length, 0) },
      files: P.files.map((f) => ({ id: f.id, rel: f.rel, header: f.isHeader, size: f.size })),
      symbols,
    };
  }

  // Build rules, descriptors and .ini files: strings, numbers and comments only
  // State of the compiled project, in words. blocking: resaving assets now would be wrong.
  function buildInfo(P, eng) {
    const b = U.buildState(P, eng && eng.root && !eng.invalid ? eng.root : null);
    // a build that just succeeded through this app counts – even when the linker left a library untouched
    // or the libraries are not where this check expects them
    if (b.state !== 'ok' && state.builtOk.get(P.projectRoot) > (b.sourcesAt || 0)) b.state = 'ok';
    let text = null;
    if (b.state === 'missing' && b.otherEngine) text = T('The project was compiled with a different build of the engine. Compile it again first – otherwise the editor refuses to start.');
    else if (b.state === 'missing') text = T('The project has not been compiled for the editor yet (missing in {0}: {1}). Compile it first – without these libraries the editor quits right away.', b.binRel, b.missing.join(', '));
    else if (b.state === 'stale') text = T('The compiled project is older than the sources ({0} was changed after the last build). Compile first – otherwise the editor runs the code from before the rename and cannot find the new names.', b.file);
    return { state: b.state, blocking: b.state === 'missing' || b.state === 'stale', text };
  }

  function highlightAux(file) {
    const tok = file.tok, text = tok.text, spans = [];
    if (file.plain) {
      for (let l = 0; l < tok.lineStarts.length; l++) {
        const s = tok.lineStarts[l]; let e = l + 1 < tok.lineStarts.length ? tok.lineStarts[l + 1] - 1 : text.length;
        if (text.charCodeAt(e - 1) === 13) e--;
        const line = text.slice(s, e);
        if (/^\s*[;#]/.test(line)) spans.push(s, e, HL.comment);
        else if (/^\s*\[/.test(line)) spans.push(s, e, HL.type);
        else { const eq = line.indexOf('='); if (eq > 0) spans.push(s, s + eq, HL.kw); }
      }
      return spans;
    }
    let c = 0; const nc = tok.comments.length / 2;
    for (let i = 0; i < tok.n; i++) {
      const s = tok.starts[i], e = tok.ends[i];
      while (c < nc && tok.comments[c * 2] < s) { spans.push(tok.comments[c * 2], tok.comments[c * 2 + 1], HL.comment); c++; }
      const ty = tok.types[i];
      if (ty === TK.STR || ty === TK.CHR) spans.push(s, e, HL.str);
      else if (ty === TK.NUM) spans.push(s, e, HL.num);
      else if (ty === TK.ID) {
        const w = text.slice(s, e);
        if (/^(using|public|private|protected|class|new|string|base|if|else|return|true|false|null|void|static|bool|int)$/.test(w)) spans.push(s, e, HL.kw);
        else if (/^[A-Z]/.test(w) && text.charCodeAt(e) !== 40) spans.push(s, e, HL.type);
      }
    }
    while (c < nc) { spans.push(tok.comments[c * 2], tok.comments[c * 2 + 1], HL.comment); c++; }
    return spans;
  }

  function highlight(P, file) {
    const tok = file.tok, text = tok.text, spans = [];
    Values.umacroPairs(file);
    let c = 0; const nc = tok.comments.length / 2;
    for (let i = 0; i < tok.n; i++) {
      const s = tok.starts[i], e = tok.ends[i];
      while (c < nc && tok.comments[c * 2] < s) { spans.push(tok.comments[c * 2], tok.comments[c * 2 + 1], HL.comment); c++; }
      const ty = tok.types[i]; let cls = -1;
      if (ty === TK.PP) cls = HL.pp;
      else if (ty === TK.STR) cls = (tok.flags[i] & 4) ? HL.inc : HL.str;
      else if (ty === TK.CHR) cls = HL.inc;
      else if (ty === TK.NUM) cls = file._pairTok.has(i) ? HL.val : HL.num;
      else if (ty === TK.ID) {
        const w = text.slice(s, e);
        if (A.KEYWORDS.has(w)) cls = HL.kw;
        else if (UMACROS.has(w) || /^GENERATED_[A-Z_]*BODY$/.test(w)) cls = HL.umacro;
        else if (BUILTIN.has(w) || UE_TYPES.has(w) || P.types.has(w) || /^[AUFESTI][A-Z][a-z]/.test(w)) cls = HL.type;
        else if (/^[A-Z][A-Z0-9_]{2,}$/.test(w) || /_API$/.test(w)) cls = HL.macro;
        else if (text.charCodeAt(e) === 40 || (text.charCodeAt(e) === 32 && text.charCodeAt(e + 1) === 40)) cls = HL.fn;
        else cls = HL.plain;
      }
      if (cls >= 0) spans.push(s, e, (tok.flags[i] & F_INACTIVE) ? HL.dim : cls);
    }
    while (c < nc) { spans.push(tok.comments[c * 2], tok.comments[c * 2 + 1], HL.comment); c++; }
    return spans;
  }

  function outline(P, file) {
    const V = file.V, m = file.model, items = [];
    const at = (k) => ({ offset: V.start(k), line: lineOf(file.tok, V.start(k)) + 1 });
    for (const c of m.classes) {
      items.push(Object.assign({ name: c.name, kind: c.kind, depth: c.outer ? 1 : 0, ue: !!c.macro, pos: c.k }, at(c.k)));
      const members = m.functions.filter((f) => f.owner === c.name && f.inClass && !f.isCtor && !f.isDtor && !f.isOperator).map((f) => ({ r: f, kind: 'function' }))
        .concat(m.variables.filter((v) => v.owner === c.name).map((v) => ({ r: v, kind: 'variable' })));
      members.sort((a, b) => a.r.k - b.r.k);
      for (const mm of members) items.push(Object.assign({ name: mm.r.name, kind: mm.kind, depth: 1, ue: !!mm.r.macro, pos: mm.r.k }, at(mm.r.k)));
    }
    for (const e of m.enums) {
      if (e.k < 0) continue;
      items.push(Object.assign({ name: e.nsAlias || e.name, kind: 'enum', depth: 0, ue: !!e.macro, pos: e.k }, at(e.k)));
      for (const v of e.values) items.push(Object.assign({ name: v.name, kind: 'enumValue', depth: 1, ue: false, pos: v.k }, at(v.k)));
    }
    for (const d of m.delegates) items.push(Object.assign({ name: d.name, kind: 'delegate', depth: 0, ue: d.dynamic, pos: d.k }, at(d.k)));
    for (const f of m.functions) {
      if (f.inClass || f.isCtor || f.isDtor || f.isOperator) continue;
      items.push(Object.assign({ name: (f.owner ? f.owner + '::' : '') + f.name, kind: f.owner ? 'function' : 'freeFunction', depth: 0, ue: false, pos: f.k }, at(f.k)));
    }
    for (const v of m.variables) if (!v.owner) items.push(Object.assign({ name: v.name, kind: 'global', depth: 0, ue: false, pos: v.k }, at(v.k)));
    for (const d of file.tok.defines) items.push({ name: d.name, kind: 'macro', depth: 0, ue: false, pos: 1e9, offset: file.tok.starts[d.tok], line: lineOf(file.tok, file.tok.starts[d.tok]) + 1 });
    // keep classes together with their members, everything else by position
    const top = []; let cur = null;
    for (const it of items) { if (it.depth === 0) { cur = { head: it, kids: [] }; top.push(cur); } else if (cur) cur.kids.push(it); }
    top.sort((a, b) => a.head.offset - b.head.offset);
    const flat = [];
    for (const t of top) { flat.push(t.head); for (const kid of t.kids) flat.push(kid); }
    return flat.map((it) => ({ name: it.name, kind: it.kind, depth: it.depth, ue: it.ue, offset: it.offset, line: it.line }));
  }

  function declText(sym) {
    const d = sym.scope ? null : sym.rootDecl;
    if (sym.scope) {
      const { file, loc } = sym.scope;
      return A.lineInfo(file, file.V.start(loc.k)).lineText.trim();
    }
    if (!d || !d.file) return '';
    const file = d.file;
    const start = d.kind === 'macro' ? file.tok.starts[d.tokIndex] : file.V.start(d.k);
    return A.lineInfo(file, start).lineText.trim();
  }

  function analysisPayload(P, sym) {
    const occsRaw = A.analyze(P, sym);
    const fileInfo = A.fileRenameInfo(P, sym);
    const block = renameBlock(P, sym);
    const exp = BP.exposure(P, sym);
    // "Not affected" can be tens of thousands of places for common names: the count stays exact, only a slice is sent
    let exShown = 0;
    const lean = occsRaw.filter((o) => o.level !== 'excluded' || exShown++ < 400);
    const all = fileInfo ? lean.concat(fileInfo.includes) : lean;
    state.cache.set(sym.id, { sym, occs: occsRaw, fileInfo, exp });
    if (state.cache.size > 30) state.cache.delete(state.cache.keys().next().value);
    const counts = { certain: 0, likely: 0, possible: 0, excluded: 0, string: 0, comment: 0, files: 0 };
    const fileSet = new Set();
    for (const o of occsRaw) {
      if (o.category === 'code') counts[o.level]++; else counts[o.category] = (counts[o.category] || 0) + 1;
      if (o.level !== 'excluded') fileSet.add(o.fileId);
    }
    counts.files = fileSet.size; counts.excludedShown = Math.min(counts.excluded, 400);
    const d = sym.rootDecl;
    let declFileId = null, declOffset = null, declLine = null, declLineText = null;
    const md = sym.kind === 'module' ? Modules.moduleDecl(P, sym) : null;
    if (md) { declFileId = md.file.id; declOffset = md.offset; declLineText = A.lineInfo(md.file, md.offset).lineText.trim(); }
    else if (sym.scope) { declFileId = sym.scope.file.id; declOffset = sym.scope.file.V.start(sym.scope.loc.k); }
    else if (d && d.file) { declFileId = d.file.id; declOffset = d.kind === 'macro' ? d.file.tok.starts[d.tokIndex] : d.file.V.start(d.k); }
    if (declFileId !== null) declLine = lineOf(P.fileById(declFileId).tok, declOffset) + 1;
    const m = sym.macro;
    const redirect = BP.redirectFor(P, sym, sym.name);
    const q = BP.assetQuery(P, sym);
    const notes = [];
    if (sym.note) notes.push(sym.note);
    if (sym.kind === 'function' && sym.overloads > 1) notes.push(sym.overloads + (' ' + T('overloads share this name and are renamed together.')));
    if (sym.kind === 'function' && sym.family && sym.family.size > 1 && sym.isVirtual && !sym.engineOverride) notes.push(T('Virtual function: overrides in derived classes are renamed as well.'));
    if (sym.kind === 'interface') notes.push((T('Interface pair:') + ' ') + sym.variants[0].text + (' ' + T('and') + ' ') + sym.variants[1].text + (' ' + T('are renamed together.')));
    if (sym.kind === 'local') notes.push((T('Only valid inside') + ' ') + sym.owner + '.');
    if (sym.kind === 'param') notes.push((T('Parameter of') + ' ') + sym.owner + T('. Parameters with the same name in declaration and definition are renamed together.'));
    if (sym.fileLocal) notes.push((T('Static: visible in') + ' ') + sym.fileLocal.name + (' ' + T('only.')));
    if (sym.duplicates) notes.push(T('This type name is declared more than once in the project. Please check the occurrences carefully.'));
    if (sym.kind === 'value') {
      if (sym.key) notes.push((T('Only the value changes. The key') + ' ') + sym.key + (' ' + T('is defined by Unreal and stays.')));
      else notes.push(T('All places with exactly this text') + (sym.ctx ? ' in ' + sym.ctx + '(…)' : '') + (' ' + T('are preselected. The same text in a different context is listed under “Possible”.')));
      if (occsRaw.some((o) => o.level === 'likely')) notes.push(T('Subcategories (') + sym.value + T('|…) are selected as well; only the leading part is replaced there.'));
      notes.push(T('Each row shows which property or function it belongs to. Untick whatever should not move along.'));
    }
    if (sym.kind === 'file') notes.push(T('Files with the same base name (for example .h and .cpp) are renamed together. Untick a file to leave it as it is.'));
    if (sym.kind === 'module') for (const n of Modules.moduleNotes(P, sym)) notes.push(n);
    return {
      symbol: {
        id: sym.id, name: sym.name, kind: sym.kind, kindLabel: sym.kind === 'value' ? (sym.key ? T('Value in U-macros') : T('Text in code')) : T(KIND_LABEL[sym.kind] || sym.kind), owner: sym.owner || null,
        isValue: sym.kind === 'value', valueKey: sym.key || null, isFile: sym.kind === 'file', isModule: sym.kind === 'module',
        apiMacro: sym.kind === 'module' ? Modules.apiMacro(sym.name) : null,
        parentDir: sym.kind === 'module' && !sym.module.inRoot ? path.dirname(sym.module.dir) : null,
        declFileId, declOffset, declLine, declRel: declFileId !== null ? P.fileById(declFileId).rel : null, declText: declLineText || declText(sym),
        family: sym.family ? Array.from(sym.family) : null,
        ue: m ? { macro: m.name, specs: m.order || [], meta: Array.from(m.meta.values()).map((x) => x.key) } : null,
        notes, block,
      },
      occurrences: all.map((o) => ({
        id: o.id, fileId: o.fileId, rel: o.rel, start: o.start, end: o.end, line: o.line, col: o.col, lineText: o.lineText,
        category: o.category, level: o.level, reason: o.reason, role: o.role, checked: o.checked, text: o.variant ? o.variant.text : null, title: o.title || null,
        locked: !!o.locked,
      })),
      counts,
      fileRename: fileInfo ? { base: fileInfo.base, files: fileInfo.files.map((f) => f.rel), includes: fileInfo.includes.length } : null,
      exposure: exp,
      verdict: BP.verdict(exp, null),
      assetCheck: !!q,
      contentAvailable: P.contentDirs().length > 0,
      redirect: redirect ? { type: redirect.type, iniPath: redirect.iniPath, iniRel: redirect.iniPath && P.projectRoot ? path.relative(P.projectRoot, redirect.iniPath).split(path.sep).join('/') : null, note: redirect.note } : null,
    };
  }

  function cached(P, symbolId) {
    let c = state.cache.get(symbolId);
    if (!c) {
      const sym = A.symbolById(P, symbolId);
      if (!sym) throw new Error(T('The symbol could not be found any more. Please select it again.'));
      analysisPayload(P, sym);
      c = state.cache.get(symbolId);
    }
    return c;
  }

  function planFor(P, args) {
    const c = cached(P, args.symbolId);
    const block = renameBlock(P, c.sym);
    if (block) throw new Error(block);
    const v = validateName(P, c.sym, args.newName, c.occs);
    if (!v.ok) throw new Error(v.messages.find((m) => m.level === 'error').text);
    const newName = c.sym.kind === 'interface' ? 'I' + args.newName.slice(1) : args.newName;
    const redirect = BP.redirectFor(P, c.sym, newName);
    return { c, plan: buildPlan(P, c.sym, newName, c.occs, c.fileInfo, redirect, { selected: args.selected, renameFiles: args.renameFiles, addRedirect: args.addRedirect }) };
  }

  loadSettings();

  const api = {
    async getSettings() { return loadSettings(); },
    async setSettings(patch) {
      Object.assign(loadSettings(), patch || {});
      if (patch && patch.lang) { state.settings.lang = I18N.setLang(patch.lang); state.cache.clear(); }
      saveSettings();
      return state.settings;
    },
    async strings() { const s = loadSettings(); return { lang: s.lang, languages: I18N.languages, dict: I18N.strings(s.lang) }; },

    async openProject({ root }) {
      if (!root || !fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error((T('Folder not found:') + ' ') + root);
      const P = new Project(root);
      await P.scan((p) => emit('progress', p));
      state.project = P; state.cache.clear(); state.assets = new AssetIndex();
      state.backups = new Backups(backupDirFor(P));
      const s = loadSettings();
      s.recent = [P.root].concat(s.recent.filter((r) => r !== P.root)).slice(0, 8);
      saveSettings();
      emit('progress', { phase: 'done' });
      return summary(P);
    },

    async refresh() {
      const P = need();
      const changed = P.refresh();
      if (changed) state.cache.clear();
      return { changed, summary: changed ? summary(P) : null };
    },

    async getFile({ fileId }) {
      const P = need(); const file = P.fileById(fileId);
      if (!file) throw new Error(T('File not found.'));
      if (file.aux) return { id: file.id, rel: file.rel, text: file.text, spans: highlightAux(file), outline: [], enc: file.enc, aux: true };
      return { id: file.id, rel: file.rel, text: file.text, spans: highlight(P, file), outline: outline(P, file), enc: file.enc };
    },

    async symbolAt({ fileId, offset }) {
      const P = need(); const file = P.fileById(fileId);
      if (!file || file.aux) return null;
      const sym = A.resolveAt(P, file, offset);
      return sym ? analysisPayload(P, sym) : null;
    },

    // Rename a file: the symbol is the file's base name (MyActor for MyActor.h / MyActor.cpp)
    async symbolForFile({ fileId }) {
      const P = need(); const file = P.fileById(fileId);
      if (!file || file.aux) return null;
      const sym = Files.fileSymbol(P, Files.stem(file.name));
      return sym ? analysisPayload(P, sym) : null;
    },

    // Rename a module: the folder with <Name>.Build.cs ("C++ Classes/<Name>" in the editor)
    async symbolForModule({ name }) {
      const P = need();
      const sym = Modules.moduleSymbol(P, name);
      return sym ? analysisPayload(P, sym) : null;
    },

    async analyze({ symbolId }) {
      const P = need();
      const sym = A.symbolById(P, symbolId);
      return sym ? analysisPayload(P, sym) : null;
    },

    async validate({ symbolId, newName }) {
      const P = need(); const c = cached(P, symbolId);
      const block = renameBlock(P, c.sym);
      if (block) return { ok: false, messages: [{ level: 'error', text: block }], redirectLine: null, fileBase: null };
      const v = validateName(P, c.sym, newName, c.occs);
      let redirectLine = null, fileBase = null;
      if (v.ok) {
        const nn = c.sym.kind === 'interface' ? 'I' + newName.slice(1) : newName;
        const r = BP.redirectFor(P, c.sym, nn); redirectLine = r ? r.line : null;
        if (c.fileInfo) fileBase = A.stripPrefix(nn);
      }
      return { ok: v.ok, messages: v.messages, redirectLine, fileBase };
    },

    async preview(args) {
      const P = need();
      if (P.refresh()) { state.cache.clear(); throw Object.assign(new Error(T('Files were changed outside the app. The analysis has been updated – please review the occurrences again.')), { code: 'STALE' }); }
      const { plan } = planFor(P, args);
      return previewPlan(P, plan);
    },

    async apply(args) {
      const P = need();
      if (P.refresh()) { state.cache.clear(); throw Object.assign(new Error(T('Files were changed outside the app. The analysis has been updated – please review the occurrences again.')), { code: 'STALE' }); }
      const { c, plan } = planFor(P, args);
      if (!plan.count && !plan.fileRenames.length && !plan.dirRenames.length) throw new Error(T('No occurrence is selected.'));
      const isValue = c.sym.kind === 'value';
      const isFile = c.sym.kind === 'file';
      const isModule = c.sym.kind === 'module';
      const label = isModule ? T('Module') + ' ' + plan.oldName + ' → ' + plan.newName : isValue ? (c.sym.key || T('Text')) + (' ' + T('“')) + plan.oldName + T('” → “') + plan.newName + T('”')
        : isFile ? T('File') + ' ' + plan.oldName + ' → ' + plan.newName
        : (c.sym.owner && ['function', 'variable', 'enumValue'].includes(c.sym.kind) ? c.sym.owner + '::' : '') + plan.oldName + ' → ' + plan.newName;
      // Before renaming, remember which assets use the old name (for "Update Blueprints")
      const pend = pendingFor(P); let assetHits = [], query = null;
      if (pend && !isValue) {
        query = BP.assetQuery(P, c.sym);
        const dirs = P.contentDirs();
        if (query && dirs.length) {
          await state.assets.build(dirs, P.projectRoot, (p) => emit('progress', p)); emit('progress', { phase: 'done' });
          assetHits = state.assets.query(query).hits.filter((h) => h.level !== 'low');
        }
      }
      const touched = new Set(Array.from(plan.perFile.keys()).map((id) => P.fileById(id).abs));
      const result = applyPlan(P, plan, state.backups, label, pend ? [pend.file] : []);
      if (pend && assetHits.length) {
        pend.add({
          id: result.backupId, at: new Date().toISOString(), label, oldName: plan.oldName, newName: plan.newName, query,
          redirectLine: plan.redirect ? plan.redirect.line : null, iniPath: plan.redirect ? plan.redirect.iniPath : null,
          assets: assetHits.map((h) => ({ rel: h.rel, name: h.name, kind: h.kind, level: h.level })),
        });
      }
      P.refresh(touched); state.cache.clear();
      const hints = [];
      if (isModule) hints.push(T('Close the editor and your IDE, then delete the folders Binaries and Intermediate – they still contain the build of the old module.'));
      if (plan.fileRenames.length) hints.push(T('Files were renamed: regenerate the project files (right-click the .uproject → “Generate project files”).'));
      hints.push(isValue ? T('Recompile the project so the editor shows the new values.') : T('Recompile the project. Close the editor first, otherwise header changes are only partly picked up.'));
      if (plan.redirect && assetHits.length) hints.push((T('The core redirect is in') + ' ') + path.basename(plan.redirect.iniPath) + (' ' + T('– so the') + ' ') + assetHits.length + (' ' + T('affected assets keep working right away. Via “Blueprints” in the header, Unreal can write the new name permanently into these assets after compiling.')));
      else if (plan.redirect) hints.push((T('The core redirect is in') + ' ') + path.basename(plan.redirect.iniPath) + '.');
      else if (c.exp.reflected && assetHits.length) hints.push((T('Without a core redirect,') + ' ') + assetHits.length + (' ' + T('assets can no longer find the symbol. They have to be adjusted by hand in the editor.')));
      return Object.assign(result, {
        label, hints, summary: summary(P), newName: plan.newName, renamedTo: plan.fileRenames.map((r) => r.finalRel),
        movedDirs: plan.dirRenames.map((d) => ({ fromRel: d.fromRel, toRel: d.toRel })),
        newSymbolId: isValue ? Values.makeSymbol(c.sym.key, plan.newName, c.sym.ctx).id : isFile ? 'f:' + plan.newName : isModule ? 'mod:' + plan.newName : null, assetHits: assetHits.length,
      });
    },

    async assets({ symbolId }) {
      const P = need(); const c = cached(P, symbolId);
      const q = BP.assetQuery(P, c.sym);
      if (!q) return { scan: null, verdict: BP.verdict(c.exp, null) };
      const dirs = P.contentDirs();
      if (!dirs.length) { const scan = { available: false, total: 0, hits: [] }; return { scan, verdict: BP.verdict(c.exp, scan) }; }
      await state.assets.build(dirs, P.projectRoot, (p) => emit('progress', p));
      emit('progress', { phase: 'done' });
      const scan = state.assets.query(q);
      return { scan: { available: true, total: scan.total, hits: scan.hits.slice(0, 300).map((h) => ({ rel: h.rel, name: h.name, kind: T(h.kind), level: h.level, evidence: h.evidence })) }, verdict: BP.verdict(c.exp, scan) };
    },

    async listBackups() { need(); return { dir: state.backups.dir, items: state.backups.list() .map((m) => ({ id: m.id, createdAt: m.createdAt, label: m.label, detail: m.detail, kind: m.kind, files: m.files.length, bytes: m.bytes })) }; },

    // ---- update Blueprints through the engine ----
    async bpStatus() {
      const P = need(); const pend = pendingFor(P);
      if (!pend) return { available: false, reason: P.isPlugin ? T('The folder belongs to a plugin without its own .uproject. To resave the assets, open the Source folder of the project that uses the plugin.') : T('No .uproject was found for this folder.'), items: [], engine: null };
      const s = loadSettings();
      const eng = U.findEngine(P, (s.engines || {})[P.projectRoot] || null);
      const tools = eng && eng.root && !eng.invalid ? U.engineTools(eng.root) : null;
      const raw = pend.load(), dirs = P.contentDirs();
      if (raw.length && dirs.length) await state.assets.build(dirs, P.projectRoot, null);
      const iniText = new Map();
      const iniHas = (ini, line) => { if (!ini || !line) return false; if (!iniText.has(ini)) { try { iniText.set(ini, decode(fs.readFileSync(ini)).text); } catch (e) { iniText.set(ini, ''); } } return iniText.get(ini).includes(line); };
      const openAbs = new Set();
      const items = raw.map((it) => {
        const still = new Set(dirs.length ? state.assets.query(it.query).hits.map((h) => h.rel) : []);
        const assets = it.assets.map((a) => {
          const abs = path.join(P.projectRoot, a.rel), exists = fs.existsSync(abs), open = exists && still.has(a.rel);
          if (open) openAbs.add(abs);
          return { rel: a.rel, name: a.name, kind: T(a.kind), level: a.level, exists, open, resaved: !!a.resaved };
        });
        return { id: it.id, at: it.at, label: it.label, redirectLine: it.redirectLine, redirectPresent: iniHas(it.iniPath, it.redirectLine), assets, open: assets.filter((a) => a.open).length, openSure: assets.filter((a) => a.open && !a.resaved).length };
      });
      const t = tools || { plat: '', editorCmd: null, buildScript: null };
      return {
        available: true, items, target: U.editorTarget(P), projectFile: P.projectFile,
        engine: eng ? { root: eng.root || null, source: eng.source || null, version: eng.version || null, assoc: eng.assoc || null, missing: !!eng.missing, invalid: !!eng.invalid, editorCmd: t.editorCmd, buildScript: t.buildScript } : null,
        commands: { build: t.buildScript ? U.buildCommand(P, eng, t).display : null, resave: t.editorCmd && openAbs.size ? U.resaveCommand(P, eng, t, Array.from(openAbs), {}).display : null },
        build: buildInfo(P, eng),
        running: !!state.tool.child, log: state.tool.log.slice(-400),
      };
    },

    async setEngine({ root }) {
      const P = need(); const s = loadSettings();
      if (!s.engines) s.engines = {};
      if (!root) delete s.engines[P.projectRoot];
      else {
        if (!U.isEngineRoot(root)) throw new Error(T('This folder does not contain an Unreal Engine. Expected is the folder that contains “Engine/Binaries” – for example …/Epic Games/UE_5.4.'));
        s.engines[P.projectRoot] = root;
      }
      saveSettings();
      return api.bpStatus();
    },

    async bpRun({ step, assets, autoCheckout, force }) {
      const P = need(); const pend = pendingFor(P);
      if (!pend) throw new Error(T('No .uproject was found for this folder.'));
      if (state.tool.child) throw new Error(T('Another task is already running.'));
      const s = loadSettings();
      const eng = U.findEngine(P, (s.engines || {})[P.projectRoot] || null);
      const over = env.toolOverride && env.toolOverride[step];
      if ((!eng || !eng.root || eng.invalid) && !over) throw new Error(T('The Unreal Engine for this project was not found. Please choose the engine folder.'));
      const tools = eng && eng.root && !eng.invalid ? U.engineTools(eng.root) : { plat: 'Win64', editorCmd: null, buildScript: null };
      let spec, backupId = null, rels = [];
      if (step === 'build') {
        if (!tools.buildScript && !over) throw new Error(T('The engine\'s build script was not found (Engine/Build/BatchFiles).'));
        spec = U.buildCommand(P, eng, tools);
      } else if (step === 'resave') {
        const base = P.projectRoot + path.sep;
        const abs = [];
        for (const rel of assets || []) { const a = path.resolve(P.projectRoot, rel); if (a.startsWith(base) && /\.(uasset|umap)$/i.test(a) && fs.existsSync(a)) { abs.push(a); rels.push(rel); } }
        if (!abs.length) throw new Error(T('No asset is selected.'));
        if (!tools.editorCmd && !over) throw new Error(T('UnrealEditor-Cmd was not found in the engine (Engine/Binaries).'));
        // never let the editor resave assets with binaries from before the rename
        const bi = buildInfo(P, eng);
        if (bi.blocking && !force) { const e = new Error(bi.text); e.code = 'NOT_BUILT'; throw e; }
        spec = U.resaveCommand(P, eng, tools, abs, { autoCheckout });
        const b = state.backups.create({ root: P.root, files: [], extra: abs.concat([pend.file]), kind: 'assets', label: T('Assets before resaving'), detail: abs.length + (abs.length === 1 ? (' ' + T('asset')) : (' ' + T('assets'))) });
        backupId = b.id;
      } else throw new Error(T('Unknown step.'));
      if (over) spec = Object.assign({}, spec, { cmd: over[0], args: over.slice(1).concat(spec.args), script: false });
      spec.cwd = P.projectRoot;
      state.tool.log = [];
      const all = []; // complete output of this run, for the diagnosis
      const line = (l) => { all.push(l); if (all.length > 20000) all.shift(); state.tool.log.push(l); if (state.tool.log.length > 3000) state.tool.log.shift(); emit('toollog', { line: l }); };
      line('> ' + spec.display);
      const stat = (rel) => { try { const st = fs.statSync(path.join(P.projectRoot, rel)); return st.size + ':' + st.mtimeMs; } catch (e) { return null; } };
      const before = new Map(rels.map((rel) => [rel, stat(rel)]));
      state.tool.child = true;
      const r = await U.run(spec, line, state.tool);
      state.tool.child = null;
      line(r.code === 0 ? T('Done.') : (T('Exited with code') + ' ') + r.code + (r.signal ? (' ' + T('(cancelled)')) : '') + '.');
      // an asset counts as resaved when the editor really wrote it – whatever the exit code says
      const written = rels.filter((rel) => stat(rel) !== before.get(rel));
      if (step === 'resave' && written.length) {
        const set = new Set(written), items = pend.load();
        for (const it of items) for (const a of it.assets) if (set.has(a.rel)) a.resaved = true;
        pend.save(items);
      }
      if (step === 'build' && r.code === 0) state.builtOk.set(P.projectRoot, Date.now());
      const status = await api.bpStatus();
      let diagnosis = null, logFile = null;
      if (step === 'resave' && spec.tailFile && fs.existsSync(spec.tailFile)) logFile = spec.tailFile;
      if (r.code !== 0 && !r.signal) {
        diagnosis = U.diagnose(step, (logFile ? U.readLog(logFile) + '\n' : '') + all.join('\n'), r.code);
        for (const c of diagnosis.causes) line('→ ' + c);
      }
      const stillOpen = new Set(); for (const it of status.items) for (const a of it.assets) if (a.open) stillOpen.add(a.rel);
      const remaining = rels.filter((rel) => stillOpen.has(rel)).length;
      return {
        code: r.code, ok: r.code === 0, cancelled: !!r.signal, backupId, status, diagnosis, logFile,
        written: written.length, remaining, updated: step === 'resave' && rels.length > 0 && remaining === 0 && written.length > 0,
      };
    },

    // tests only: forget that a build ran in this session
    _forgetBuild() { state.builtOk.clear(); },

    async bpCancel() {
      const c = state.tool.child;
      if (c && c.pid) {
        try {
          // on Windows, end the whole process tree (cmd.exe -> build tools)
          if (process.platform === 'win32') require('child_process').spawn('taskkill', ['/pid', String(c.pid), '/T', '/F'], { windowsHide: true });
          else c.kill();
        } catch (e) { /* already finished */ }
      }
      return { ok: true };
    },

    async bpFinish({ id, removeRedirect }) {
      const P = need(); const pend = pendingFor(P);
      if (!pend) throw new Error(T('No .uproject was found for this folder.'));
      const items = pend.load(); const it = items.find((x) => x.id === id);
      if (!it) return api.bpStatus();
      if (removeRedirect && it.redirectLine && it.iniPath && fs.existsSync(it.iniPath)) {
        state.backups.create({ root: P.root, files: [], extra: [it.iniPath, pend.file], kind: 'manual', label: T('Before removing the core redirect'), detail: it.label });
        const d = decode(fs.readFileSync(it.iniPath));
        const eol = /\r\n/.test(d.text) ? '\r\n' : '\n';
        let lines = d.text.split(/\r?\n/).filter((l) => l.trim() !== it.redirectLine);
        // also remove an empty [CoreRedirects] section
        const head = lines.findIndex((l) => /^\s*\[CoreRedirects\]\s*$/i.test(l));
        if (head >= 0) {
          let end = head + 1; while (end < lines.length && !/^\s*\[/.test(lines[end])) end++;
          if (lines.slice(head + 1, end).every((l) => l.trim() === '')) { lines.splice(head, end - head); while (lines.length > 1 && lines[lines.length - 1] === '' && lines[lines.length - 2] === '') lines.pop(); }
        }
        writeAtomic(it.iniPath, encode(lines.join(eol), d.enc));
      }
      pend.save(items.filter((x) => x.id !== id));
      return api.bpStatus();
    },
    // ---- batch tools: randomise function names / strip comments ----

    // How many functions and comments a batch run would touch, for the scope picker.
    async batchInfo({ fileIds }) {
      const P = need();
      const fns = Batch.collectFunctions(P, { fileIds: fileIds || null }).syms;
      let comments = 0, commentFiles = 0;
      const set = fileIds ? new Set(fileIds) : null;
      for (const f of P.files) {
        if (f.aux) continue;
        if (set && !set.has(f.id)) continue;
        const n = f.tok.comments.length / 2;
        if (n) { comments += n; commentFiles++; }
      }
      return { functions: fns.length, comments, commentFiles, totalFiles: P.files.filter((f) => !f.aux).length };
    },

    // Randomise every function name (optionally only in the chosen files).
    // mode 'preview' returns the before/after and the full old→new mapping and
    // caches the plan; mode 'apply' executes the cached plan under one backup.
    async batchRandomize({ fileIds, addRedirect, includeFree, mode, seed }) {
      const P = need();
      if (mode === 'apply') {
        if (P.refresh()) { state.cache.clear(); state.batch = null; throw Object.assign(new Error(T('Files were changed outside the app. Please run the preview again.')), { code: 'STALE' }); }
        const b = state.batch;
        if (!b || b.kind !== 'randomize') throw new Error(T('Please run the preview again.'));
        const label = T('Randomise function names') + ' (' + b.plan.mapping.length + ')';
        const result = Batch.applyBatchPlan(P, b.plan, state.backups, label, []);
        state.batch = null;
        P.refresh(new Set(Array.from(b.plan.merged.perFile.keys()).map((id) => { const f = P.fileById(id); return f ? f.abs : null; }).filter(Boolean)));
        state.cache.clear();
        const hints = [
          T('Recompile the project. Close the editor first, otherwise header changes are only partly picked up.'),
          result.redirects ? (result.redirects + (' ' + T('core redirects were added so Blueprints keep working. Via “Blueprints” in the header, Unreal can write the new names permanently into the assets after compiling.'))) : T('Reflected functions received a core redirect where needed.'),
        ];
        return Object.assign(result, { label, hints, summary: summary(P) });
      }
      if (P.refresh()) state.cache.clear();
      const plan = Batch.buildRandomPlan(P, { fileIds: fileIds || null, addRedirect: addRedirect !== false, includeFree: includeFree !== false, seed });
      state.batch = { kind: 'randomize', plan };
      return Batch.preview(P, plan);
    },

    // Remove every comment (optionally only in the chosen files; keepDoc leaves /** */ and /// alone).
    async stripComments({ fileIds, keepDoc, mode }) {
      const P = need();
      if (mode === 'apply') {
        if (P.refresh()) { state.cache.clear(); state.batch = null; throw Object.assign(new Error(T('Files were changed outside the app. Please run the preview again.')), { code: 'STALE' }); }
        const b = state.batch;
        if (!b || b.kind !== 'stripComments') throw new Error(T('Please run the preview again.'));
        const label = T('Remove comments') + ' (' + b.plan.count + ')';
        const result = Batch.applyBatchPlan(P, b.plan, state.backups, label, []);
        state.batch = null;
        P.refresh(new Set(Array.from(b.plan.perFile.keys()).map((id) => { const f = P.fileById(id); return f ? f.abs : null; }).filter(Boolean)));
        state.cache.clear();
        return Object.assign(result, { label, hints: [T('Comments were removed from the source files. Recompile to be safe.')], summary: summary(P) });
      }
      if (P.refresh()) state.cache.clear();
      const plan = Batch.buildStripCommentsPlan(P, { fileIds: fileIds || null, keepDoc: !!keepDoc });
      state.batch = { kind: 'stripComments', plan };
      return Batch.preview(P, plan);
    },

    async createBackup({ label }) {
      const P = need(); P.refresh();
      const files = P.snapshotFiles();
      const m = state.backups.create({ root: P.root, files, label: label || T('Manual backup'), detail: files.length + (' ' + T('files')), kind: 'manual' });
      return { id: m.id };
    },
    async restoreBackup({ id }) {
      const P = need(); P.refresh();
      const r = state.backups.restore(id, P.snapshotFiles());
      P.refresh(new Set(P.files.map((f) => f.abs))); state.cache.clear();
      return Object.assign(r, { summary: summary(P) });
    },
    async deleteBackup({ id }) { need(); state.backups.remove(id); return { ok: true }; },
  };
  return api;
}

module.exports = { createApi, HL };
