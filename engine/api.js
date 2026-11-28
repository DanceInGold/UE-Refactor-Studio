'use strict';
// Fassade zwischen Oberfläche und Engine. Alle Rückgaben sind reine Daten (JSON-fähig),
// damit dieselbe Schnittstelle über Electron-IPC und über den Test-Server läuft.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { T, F_PP, F_INACTIVE, lineOf } = require('./lexer');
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

const KIND_LABEL = {
  class: 'Klasse', struct: 'Struct', interface: 'Interface', enum: 'Enum', enumValue: 'Enum-Wert', function: 'Funktion',
  variable: 'Variable', delegate: 'Delegate', typedef: 'Typ-Alias', macro: 'Makro', namespace: 'Namespace',
  global: 'Globale Variable', freeFunction: 'Freie Funktion', param: 'Parameter', local: 'Lokale Variable', unknown: 'Unbekannt', value: 'Wert',
};
const UE_TYPES = new Set(['FString', 'FName', 'FText', 'FVector', 'FRotator', 'FTransform', 'FQuat', 'FColor', 'FLinearColor',
  'TArray', 'TMap', 'TSet', 'TObjectPtr', 'TSubclassOf', 'TWeakObjectPtr', 'TSharedPtr', 'TSharedRef', 'TUniquePtr', 'TOptional',
  'TFunction', 'TEnumAsByte', 'TSoftObjectPtr', 'TSoftClassPtr', 'TScriptInterface']);
const HL = { plain: 0, kw: 1, type: 2, fn: 3, macro: 4, num: 5, str: 6, comment: 7, pp: 8, umacro: 9, dim: 10, val: 11, inc: 12 };

function createApi(env) {
  const state = { project: null, assets: new AssetIndex(), backups: null, cache: new Map(), settings: null, tool: { child: null, log: [] } };
  const pendingFor = (P) => (P.projectRoot && !P.isPlugin ? new U.Pending(path.join(P.projectRoot, 'Saved', 'UERefactorStudio', 'pending.json')) : null);
  const settingsFile = path.join(env.userDataDir, 'settings.json');
  const emit = (name, payload) => { try { if (env.emit) env.emit(name, payload); } catch (e) { /* Fenster zu */ } };

  function loadSettings() {
    if (state.settings) return state.settings;
    try { state.settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8')); } catch (e) { state.settings = {}; }
    if (!Array.isArray(state.settings.recent)) state.settings.recent = [];
    return state.settings;
  }
  function saveSettings() {
    try { fs.mkdirSync(env.userDataDir, { recursive: true }); fs.writeFileSync(settingsFile, JSON.stringify(state.settings, null, 2)); } catch (e) { /* nicht kritisch */ }
  }
  const need = () => { if (!state.project) throw new Error('Kein Ordner geöffnet.'); return state.project; };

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
        if (fn.owner && !fn.inClass && P.classes.has(fn.owner) && P.declares(fn.owner, fn.name)) continue; // Definition zu bekannter Deklaration
        pushSym(f, fn, fn.owner ? 'function' : 'freeFunction', fn.owner);
      }
      for (const v of m.variables) { pushSym(f, v, v.owner ? 'variable' : 'global', v.owner); nVar++; }
      for (const d of f.tok.defines) symbols.push({ name: d.name, kind: 'macro', owner: null, fileId: f.id, offset: f.tok.starts[d.tok], ue: false });
    }
    const modules = Array.from(new Set(P.files.map((f) => P.moduleOf(f)).filter(Boolean)));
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

  function highlight(P, file) {
    const tok = file.tok, text = tok.text, spans = [];
    Values.umacroPairs(file);
    let c = 0; const nc = tok.comments.length / 2;
    for (let i = 0; i < tok.n; i++) {
      const s = tok.starts[i], e = tok.ends[i];
      while (c < nc && tok.comments[c * 2] < s) { spans.push(tok.comments[c * 2], tok.comments[c * 2 + 1], HL.comment); c++; }
      const ty = tok.types[i]; let cls = -1;
      if (ty === T.PP) cls = HL.pp;
      else if (ty === T.STR) cls = (tok.flags[i] & 4) ? HL.inc : HL.str;
      else if (ty === T.CHR) cls = HL.inc;
      else if (ty === T.NUM) cls = file._pairTok.has(i) ? HL.val : HL.num;
      else if (ty === T.ID) {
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
    // Klassen mit ihren Mitgliedern zusammenhalten, den Rest nach Position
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
    // "Nicht betroffen" kann bei häufigen Namen zehntausende Stellen umfassen: Zählung bleibt exakt, angezeigt wird ein Ausschnitt
    let exShown = 0;
    const lean = occsRaw.filter((o) => o.level !== 'excluded' || exShown++ < 400);
    const all = fileInfo ? lean.concat(fileInfo.includes) : lean;
    state.cache.set(sym.id, { sym, occs: occsRaw, fileInfo, exp });
    if (state.cache.size > 30) state.cache.delete(state.cache.keys().next().value);
    const counts = { certain: 0, likely: 0, possible: 0, excluded: 0, string: 0, comment: 0, files: 0 };
    const fileSet = new Set();
    for (const o of occsRaw) {
      if (o.category === 'code') counts[o.level]++; else counts[o.category]++;
      if (o.level !== 'excluded') fileSet.add(o.fileId);
    }
    counts.files = fileSet.size; counts.excludedShown = Math.min(counts.excluded, 400);
    const d = sym.rootDecl;
    let declFileId = null, declOffset = null, declLine = null;
    if (sym.scope) { declFileId = sym.scope.file.id; declOffset = sym.scope.file.V.start(sym.scope.loc.k); }
    else if (d && d.file) { declFileId = d.file.id; declOffset = d.kind === 'macro' ? d.file.tok.starts[d.tokIndex] : d.file.V.start(d.k); }
    if (declFileId !== null) declLine = lineOf(P.fileById(declFileId).tok, declOffset) + 1;
    const m = sym.macro;
    const redirect = BP.redirectFor(P, sym, sym.name);
    const q = BP.assetQuery(P, sym);
    const notes = [];
    if (sym.note) notes.push(sym.note);
    if (sym.kind === 'function' && sym.overloads > 1) notes.push(sym.overloads + ' Überladungen tragen diesen Namen und werden gemeinsam umbenannt.');
    if (sym.kind === 'function' && sym.family && sym.family.size > 1 && sym.isVirtual && !sym.engineOverride) notes.push('Virtuelle Funktion: Overrides in abgeleiteten Klassen werden mit umbenannt.');
    if (sym.kind === 'interface') notes.push('Interface-Paar: ' + sym.variants[0].text + ' und ' + sym.variants[1].text + ' werden gemeinsam umbenannt.');
    if (sym.kind === 'local') notes.push('Gilt nur innerhalb von ' + sym.owner + '.');
    if (sym.kind === 'param') notes.push('Parameter von ' + sym.owner + '. Gleichnamige Parameter in Deklaration und Definition werden gemeinsam umbenannt.');
    if (sym.fileLocal) notes.push('Statisch: nur in ' + sym.fileLocal.name + ' sichtbar.');
    if (sym.duplicates) notes.push('Dieser Typname ist im Projekt mehrfach deklariert. Bitte die Fundstellen besonders genau prüfen.');
    if (sym.kind === 'value') {
      if (sym.key) notes.push('Geändert wird nur der Wert. Der Schlüssel ' + sym.key + ' ist von Unreal vorgegeben und bleibt.');
      else notes.push('Alle Stellen mit genau diesem Text' + (sym.ctx ? ' in ' + sym.ctx + '(…)' : '') + ' sind vorausgewählt. Derselbe Text in anderem Zusammenhang steht unter „Möglich“.');
      if (occsRaw.some((o) => o.level === 'likely')) notes.push('Unterkategorien (' + sym.value + '|…) sind mit ausgewählt; ersetzt wird dort nur der vordere Teil.');
      notes.push('Jede Zeile zeigt, zu welcher Eigenschaft oder Funktion sie gehört. Was nicht mit umziehen soll, einfach abwählen.');
    }
    return {
      symbol: {
        id: sym.id, name: sym.name, kind: sym.kind, kindLabel: sym.kind === 'value' ? (sym.key ? 'Wert in U-Makros' : 'Text im Code') : (KIND_LABEL[sym.kind] || sym.kind), owner: sym.owner || null,
        isValue: sym.kind === 'value', valueKey: sym.key || null,
        declFileId, declOffset, declLine, declRel: declFileId !== null ? P.fileById(declFileId).rel : null, declText: declText(sym),
        family: sym.family ? Array.from(sym.family) : null,
        ue: m ? { macro: m.name, specs: m.order || [], meta: Array.from(m.meta.values()).map((x) => x.key) } : null,
        notes, block,
      },
      occurrences: all.map((o) => ({
        id: o.id, fileId: o.fileId, rel: o.rel, start: o.start, end: o.end, line: o.line, col: o.col, lineText: o.lineText,
        category: o.category, level: o.level, reason: o.reason, role: o.role, checked: o.checked, text: o.variant ? o.variant.text : null, title: o.title || null,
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
      if (!sym) throw new Error('Das Symbol wurde nicht mehr gefunden. Bitte erneut auswählen.');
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

  const api = {
    async getSettings() { return loadSettings(); },
    async setSettings(patch) { Object.assign(loadSettings(), patch || {}); saveSettings(); return state.settings; },

    async openProject({ root }) {
      if (!root || !fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error('Der Ordner wurde nicht gefunden: ' + root);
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
      if (!file) throw new Error('Datei nicht gefunden.');
      return { id: file.id, rel: file.rel, text: file.text, spans: highlight(P, file), outline: outline(P, file), enc: file.enc };
    },

    async symbolAt({ fileId, offset }) {
      const P = need(); const file = P.fileById(fileId);
      if (!file) return null;
      const sym = A.resolveAt(P, file, offset);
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
      if (P.refresh()) { state.cache.clear(); throw Object.assign(new Error('Dateien wurden außerhalb geändert. Die Analyse wurde aktualisiert – bitte die Fundstellen erneut prüfen.'), { code: 'STALE' }); }
      const { plan } = planFor(P, args);
      return previewPlan(P, plan);
    },

    async apply(args) {
      const P = need();
      if (P.refresh()) { state.cache.clear(); throw Object.assign(new Error('Dateien wurden außerhalb geändert. Die Analyse wurde aktualisiert – bitte die Fundstellen erneut prüfen.'), { code: 'STALE' }); }
      const { c, plan } = planFor(P, args);
      if (!plan.count && !plan.fileRenames.length) throw new Error('Es ist keine Fundstelle ausgewählt.');
      const isValue = c.sym.kind === 'value';
      const label = isValue ? (c.sym.key || 'Text') + ' „' + plan.oldName + '“ → „' + plan.newName + '“'
        : (c.sym.owner && ['function', 'variable', 'enumValue'].includes(c.sym.kind) ? c.sym.owner + '::' : '') + plan.oldName + ' → ' + plan.newName;
      // Vor dem Umbenennen festhalten, welche Assets den alten Namen verwenden (für „Blueprints aktualisieren“)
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
      if (plan.fileRenames.length) hints.push('Dateien wurden umbenannt: Projektdateien neu erzeugen (Rechtsklick auf die .uproject → „Generate project files“).');
      hints.push(isValue ? 'Projekt neu kompilieren, damit der Editor die neuen Werte anzeigt.' : 'Projekt neu kompilieren. Der Editor sollte dabei geschlossen sein, sonst greift bei Header-Änderungen nur ein Teil.');
      if (plan.redirect && assetHits.length) hints.push('Der Core Redirect steht in ' + path.basename(plan.redirect.iniPath) + ' – damit funktionieren die ' + assetHits.length + ' betroffenen Assets sofort weiter. Über „Blueprints“ in der Kopfleiste kann Unreal den neuen Namen nach dem Kompilieren fest in diese Assets schreiben.');
      else if (plan.redirect) hints.push('Der Core Redirect steht in ' + path.basename(plan.redirect.iniPath) + '.');
      else if (c.exp.reflected && assetHits.length) hints.push('Ohne Core Redirect finden ' + assetHits.length + ' Assets das Symbol nicht mehr. Sie müssen im Editor von Hand angepasst werden.');
      return Object.assign(result, {
        label, hints, summary: summary(P), newName: plan.newName, renamedTo: plan.fileRenames.map((r) => r.toRel),
        newSymbolId: isValue ? Values.makeSymbol(c.sym.key, plan.newName, c.sym.ctx).id : null, assetHits: assetHits.length,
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
      return { scan: { available: true, total: scan.total, hits: scan.hits.slice(0, 300).map((h) => ({ rel: h.rel, name: h.name, kind: h.kind, level: h.level, evidence: h.evidence })) }, verdict: BP.verdict(c.exp, scan) };
    },

    async listBackups() { need(); return { dir: state.backups.dir, items: state.backups.list() .map((m) => ({ id: m.id, createdAt: m.createdAt, label: m.label, detail: m.detail, kind: m.kind, files: m.files.length, bytes: m.bytes })) }; },

    // ---- Blueprints über die Engine aktualisieren ----
    async bpStatus() {
      const P = need(); const pend = pendingFor(P);
      if (!pend) return { available: false, reason: P.isPlugin ? 'Der Ordner gehört zu einem Plugin ohne eigene .uproject. Zum Neu-Speichern der Assets bitte den Source-Ordner des Projekts öffnen, das das Plugin verwendet.' : 'Zu diesem Ordner wurde keine .uproject gefunden.', items: [], engine: null };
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
          return { rel: a.rel, name: a.name, kind: a.kind, level: a.level, exists, open, resaved: !!a.resaved };
        });
        return { id: it.id, at: it.at, label: it.label, redirectLine: it.redirectLine, redirectPresent: iniHas(it.iniPath, it.redirectLine), assets, open: assets.filter((a) => a.open).length, openSure: assets.filter((a) => a.open && !a.resaved).length };
      });
      const t = tools || { plat: '', editorCmd: null, buildScript: null };
      return {
        available: true, items, target: U.editorTarget(P), projectFile: P.projectFile,
        engine: eng ? { root: eng.root || null, source: eng.source || null, version: eng.version || null, assoc: eng.assoc || null, missing: !!eng.missing, invalid: !!eng.invalid, editorCmd: t.editorCmd, buildScript: t.buildScript } : null,
        commands: { build: t.buildScript ? U.buildCommand(P, eng, t).display : null, resave: t.editorCmd && openAbs.size ? U.resaveCommand(P, eng, t, Array.from(openAbs), {}).display : null },
        running: !!state.tool.child, log: state.tool.log.slice(-400),
      };
    },

    async setEngine({ root }) {
      const P = need(); const s = loadSettings();
      if (!s.engines) s.engines = {};
      if (!root) delete s.engines[P.projectRoot];
      else {
        if (!U.isEngineRoot(root)) throw new Error('In diesem Ordner liegt keine Unreal Engine. Erwartet wird der Ordner, der „Engine/Binaries“ enthält – zum Beispiel …/Epic Games/UE_5.4.');
        s.engines[P.projectRoot] = root;
      }
      saveSettings();
      return api.bpStatus();
    },

    async bpRun({ step, assets, autoCheckout }) {
      const P = need(); const pend = pendingFor(P);
      if (!pend) throw new Error('Zu diesem Ordner wurde keine .uproject gefunden.');
      if (state.tool.child) throw new Error('Es läuft bereits ein Vorgang.');
      const s = loadSettings();
      const eng = U.findEngine(P, (s.engines || {})[P.projectRoot] || null);
      const over = env.toolOverride && env.toolOverride[step];
      if ((!eng || !eng.root || eng.invalid) && !over) throw new Error('Die Unreal Engine zu diesem Projekt wurde nicht gefunden. Bitte den Engine-Ordner wählen.');
      const tools = eng && eng.root && !eng.invalid ? U.engineTools(eng.root) : { plat: 'Win64', editorCmd: null, buildScript: null };
      let spec, backupId = null, rels = [];
      if (step === 'build') {
        if (!tools.buildScript && !over) throw new Error('Das Build-Skript der Engine wurde nicht gefunden (Engine/Build/BatchFiles).');
        spec = U.buildCommand(P, eng, tools);
      } else if (step === 'resave') {
        const base = P.projectRoot + path.sep;
        const abs = [];
        for (const rel of assets || []) { const a = path.resolve(P.projectRoot, rel); if (a.startsWith(base) && /\.(uasset|umap)$/i.test(a) && fs.existsSync(a)) { abs.push(a); rels.push(rel); } }
        if (!abs.length) throw new Error('Es ist kein Asset ausgewählt.');
        if (!tools.editorCmd && !over) throw new Error('UnrealEditor-Cmd wurde in der Engine nicht gefunden (Engine/Binaries).');
        spec = U.resaveCommand(P, eng, tools, abs, { autoCheckout });
        const b = state.backups.create({ root: P.root, files: [], extra: abs.concat([pend.file]), kind: 'assets', label: 'Assets vor dem Neu-Speichern', detail: abs.length + (abs.length === 1 ? ' Asset' : ' Assets') });
        backupId = b.id;
      } else throw new Error('Unbekannter Schritt.');
      if (over) spec = Object.assign({}, spec, { cmd: over[0], args: over.slice(1).concat(spec.args), script: false });
      spec.cwd = P.projectRoot;
      state.tool.log = [];
      const line = (l) => { state.tool.log.push(l); if (state.tool.log.length > 3000) state.tool.log.shift(); emit('toollog', { line: l }); };
      line('> ' + spec.display);
      state.tool.child = true;
      const r = await U.run(spec, line, state.tool);
      state.tool.child = null;
      line(r.code === 0 ? 'Fertig.' : 'Beendet mit Rückgabewert ' + r.code + (r.signal ? ' (abgebrochen)' : '') + '.');
      if (step === 'resave' && r.code === 0) {
        const set = new Set(rels), items = pend.load();
        for (const it of items) for (const a of it.assets) if (set.has(a.rel)) a.resaved = true;
        pend.save(items);
      }
      return { code: r.code, ok: r.code === 0, backupId, status: await api.bpStatus() };
    },

    async bpCancel() {
      const c = state.tool.child;
      if (c && c.pid) {
        try {
          // unter Windows den ganzen Prozessbaum beenden (cmd.exe -> Build-Werkzeuge)
          if (process.platform === 'win32') require('child_process').spawn('taskkill', ['/pid', String(c.pid), '/T', '/F'], { windowsHide: true });
          else c.kill();
        } catch (e) { /* schon beendet */ }
      }
      return { ok: true };
    },

    async bpFinish({ id, removeRedirect }) {
      const P = need(); const pend = pendingFor(P);
      if (!pend) throw new Error('Zu diesem Ordner wurde keine .uproject gefunden.');
      const items = pend.load(); const it = items.find((x) => x.id === id);
      if (!it) return api.bpStatus();
      if (removeRedirect && it.redirectLine && it.iniPath && fs.existsSync(it.iniPath)) {
        state.backups.create({ root: P.root, files: [], extra: [it.iniPath, pend.file], kind: 'manual', label: 'Vor dem Entfernen des Core Redirects', detail: it.label });
        const d = decode(fs.readFileSync(it.iniPath));
        const eol = /\r\n/.test(d.text) ? '\r\n' : '\n';
        let lines = d.text.split(/\r?\n/).filter((l) => l.trim() !== it.redirectLine);
        // leeren Abschnitt [CoreRedirects] mit entfernen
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
    async createBackup({ label }) {
      const P = need(); P.refresh();
      const m = state.backups.create({ root: P.root, files: P.files.map((f) => f.abs), label: label || 'Manuelles Backup', detail: P.files.length + ' Dateien', kind: 'manual' });
      return { id: m.id };
    },
    async restoreBackup({ id }) {
      const P = need(); P.refresh();
      const r = state.backups.restore(id, P.files.map((f) => f.abs));
      P.refresh(new Set(P.files.map((f) => f.abs))); state.cache.clear();
      return Object.assign(r, { summary: summary(P) });
    },
    async deleteBackup({ id }) { need(); state.backups.remove(id); return { ok: true }; },
  };
  return api;
}

module.exports = { createApi, HL };
