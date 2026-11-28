'use strict';
// Liest einen Quellordner ein und baut daraus den Projekt-Index:
// Klassen mit Vererbung, Mitglieder, Enums, globale Symbole, Module und Projektwurzel.
const fs = require('fs');
const path = require('path');
const { lex } = require('./lexer');
const { parseFile } = require('./parser');
const { readText } = require('./textio');

const SOURCE_EXT = new Set(['.h', '.hpp', '.hh', '.hxx', '.cpp', '.cc', '.cxx', '.inl', '.ipp']);
const SKIP_DIRS = new Set(['intermediate', 'binaries', 'saved', 'deriveddatacache', 'content', 'thirdparty', 'node_modules',
  '.git', '.vs', '.vscode', '.idea', '.svn', '__pycache__']);

const toPosix = (p) => p.split(path.sep).join('/');

function findUp(dir, test, maxUp) {
  let cur = dir;
  for (let i = 0; i < (maxUp || 12); i++) {
    let names = [];
    try { names = fs.readdirSync(cur); } catch (e) { /* nicht lesbar */ }
    const hit = names.find(test);
    if (hit) return { dir: cur, file: path.join(cur, hit), name: hit };
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

function walk(root, out) {
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { continue; }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name.toLowerCase()) || ent.name.startsWith('.')) continue;
        stack.push(full);
      } else if (ent.isFile() && SOURCE_EXT.has(path.extname(ent.name).toLowerCase())) out.push(full);
    }
  }
  return out;
}

class Project {
  constructor(root) {
    this.root = path.resolve(root);
    this.files = [];
    this.byAbs = new Map();
    this.nextId = 1;
    this.moduleCache = new Map();
    const up = findUp(this.root, (n) => /\.uproject$/i.test(n));
    const plug = up ? null : findUp(this.root, (n) => /\.uplugin$/i.test(n));
    this.projectRoot = up ? up.dir : (plug ? plug.dir : null);
    this.projectFile = up ? up.file : (plug ? plug.file : null);
    this.projectName = up ? up.name.replace(/\.uproject$/i, '') : (plug ? plug.name.replace(/\.uplugin$/i, '') : path.basename(this.root));
    this.isPlugin = !up && !!plug;
    this.scanMs = 0;
  }

  loadFile(abs, st) {
    const r = readText(abs);
    const tok = lex(r.text);
    const model = parseFile(tok);
    const prev = this.byAbs.get(abs);
    const file = {
      id: prev ? prev.id : this.nextId++, abs, rel: toPosix(path.relative(this.root, abs)), name: path.basename(abs),
      text: r.text, enc: r.enc, hash: r.hash, size: r.size, mtimeMs: st.mtimeMs, tok, model, V: model.V,
      isHeader: /\.(h|hpp|hh|hxx|inl|ipp)$/i.test(abs),
    };
    return file;
  }

  async scan(onProgress) {
    const t0 = Date.now();
    const list = walk(this.root, []).sort();
    this.files = []; this.byAbs = new Map();
    for (let i = 0; i < list.length; i++) {
      try {
        const st = fs.statSync(list[i]);
        if (st.size > 8 * 1024 * 1024) continue; // generierte Riesendateien überspringen
        const f = this.loadFile(list[i], st);
        this.files.push(f); this.byAbs.set(f.abs, f);
      } catch (e) { /* unlesbare Datei überspringen */ }
      if (i % 25 === 0) {
        if (onProgress) onProgress({ phase: 'scan', done: i + 1, total: list.length });
        await new Promise((r) => setImmediate(r));
      }
    }
    this.buildIndex();
    this.scanMs = Date.now() - t0;
    return this;
  }

  // Prüft Änderungen auf der Platte und liest betroffene Dateien neu ein.
  refresh(force) {
    const list = walk(this.root, []).sort();
    const seen = new Set(list);
    let changed = 0;
    const files = [];
    for (const abs of list) {
      let st; try { st = fs.statSync(abs); } catch (e) { continue; }
      if (st.size > 8 * 1024 * 1024) continue;
      const prev = this.byAbs.get(abs);
      if (prev && prev.mtimeMs === st.mtimeMs && prev.size === st.size && !(force && force.has(abs))) { files.push(prev); continue; }
      try {
        const f = this.loadFile(abs, st);
        if (prev && prev.hash === f.hash) { prev.mtimeMs = st.mtimeMs; files.push(prev); continue; }
        files.push(f); changed++;
      } catch (e) { /* überspringen */ }
    }
    for (const f of this.files) if (!seen.has(f.abs)) changed++;
    if (changed) {
      this.files = files; this.byAbs = new Map(files.map((f) => [f.abs, f]));
      this.buildIndex();
    }
    return changed;
  }

  fileById(id) { return this.files.find((f) => f.id === id) || null; }

  buildIndex() {
    this.classes = new Map(); this.enums = new Map(); this.enumValues = new Map();
    this.members = new Map(); this.globals = new Map(); this.types = new Map();
    this.macros = new Map(); this.namespaces = new Map(); this.children = new Map();
    const add = (map, key, val) => { const a = map.get(key); if (a) a.push(val); else map.set(key, [val]); };
    for (const file of this.files) {
      const m = file.model; file.declAt = new Map(); file.defineAt = new Map();
      for (const c of m.classes) {
        c.file = file; file.declAt.set(c.k, c); add(this.types, c.name, c);
        if (!this.classes.has(c.name)) {
          this.classes.set(c.name, { name: c.name, rec: c, file, bases: c.bases.map((b) => b.name), members: new Map(), defs: new Map(), kind: c.kind, macro: c.macro, isTemplate: c.isTemplate });
        }
        for (const b of c.bases) { if (!this.children.has(b.name)) this.children.set(b.name, new Set()); this.children.get(b.name).add(c.name); }
      }
      for (const en of m.enums) {
        en.file = file;
        if (en.k >= 0) { file.declAt.set(en.k, en); add(this.types, en.name, en); add(this.enums, en.name, en); if (en.nsAlias) add(this.enums, en.nsAlias, en); }
        for (const v of en.values) { v.file = file; v.enumRec = en; file.declAt.set(v.k, v); add(this.enumValues, v.name, v); }
      }
      for (const d of m.delegates) { d.file = file; file.declAt.set(d.k, d); add(this.types, d.name, d); }
      for (const t of m.typedefs) { t.file = file; file.declAt.set(t.k, t); add(this.types, t.name, t); }
      for (const n of m.namespaces) { n.file = file; file.declAt.set(n.k, n); add(this.namespaces, n.name, n); }
      for (const d of file.tok.defines) { const rec = { kind: 'macro', name: d.name, tokIndex: d.tok, file }; file.defineAt.set(d.tok, rec); add(this.macros, d.name, rec); }
    }
    for (const file of this.files) {
      const m = file.model;
      for (const fn of m.functions) {
        fn.file = file; if (!fn.isOperator) file.declAt.set(fn.k, fn);
        fn.params.forEach((p) => { if (p.k >= 0) file.declAt.set(p.k, { kind: 'param', name: p.name, k: p.k, fn, index: p.index, file }); });
        if (fn.isCtor || fn.isDtor || fn.isOperator) continue;
        if (fn.owner) {
          const info = this.classes.get(fn.owner);
          if (info) add(fn.inClass ? info.members : info.defs, fn.name, fn);
          add(this.members, fn.name, fn);
        } else add(this.globals, fn.name, fn);
      }
      for (const v of m.variables) {
        v.file = file; file.declAt.set(v.k, v);
        if (v.owner) { const info = this.classes.get(v.owner); if (info) add(info.members, v.name, v); add(this.members, v.name, v); }
        else add(this.globals, v.name, v);
      }
      file.fnSpans = m.functions.slice().sort((a, b) => a.spanS - b.spanS);
      file.umacros = m.umacros.slice().sort((a, b) => a.open - b.open);
    }
  }

  // --- Vererbung ---
  ancestors(name) { // Projektklassen oberhalb von name (ohne name), nächste zuerst
    const out = [], seen = new Set([name]); const queue = [name];
    while (queue.length) {
      const c = this.classes.get(queue.shift());
      if (!c) continue;
      for (const b of c.bases) if (!seen.has(b)) { seen.add(b); if (this.classes.has(b)) { out.push(b); queue.push(b); } }
    }
    return out;
  }
  engineBases(name) { // Basisklassen, die nicht im Projekt liegen
    const out = new Set();
    for (const c of [name].concat(this.ancestors(name))) {
      const info = this.classes.get(c); if (!info) continue;
      for (const b of info.bases) if (!this.classes.has(b)) out.add(b);
    }
    return Array.from(out);
  }
  descendants(name) {
    const out = new Set(); const queue = [name];
    while (queue.length) {
      const kids = this.children.get(queue.shift());
      if (!kids) continue;
      for (const k of kids) if (!out.has(k) && k !== name) { out.add(k); queue.push(k); }
    }
    return out;
  }
  declares(cls, member) {
    const info = this.classes.get(cls);
    return !!info && (info.members.has(member) || info.defs.has(member));
  }
  findMember(cls, member) { // nächstliegende Deklaration in cls oder Projekt-Vorfahren
    for (const c of [cls].concat(this.ancestors(cls))) {
      const info = this.classes.get(c); if (!info) continue;
      const recs = info.members.get(member) || info.defs.get(member);
      if (recs && recs.length) return recs[0];
    }
    return null;
  }
  rootDeclarer(cls, member) { // oberste Projektklasse, die das Mitglied deklariert
    let best = this.declares(cls, member) ? cls : null;
    for (const a of this.ancestors(cls)) if (this.declares(a, member)) best = a;
    return best;
  }
  interfaceTwin(name) {
    const info = this.classes.get(name);
    if (!info || name.length < 2) return null;
    const rest = name.slice(1);
    if (name[0] === 'U' && info.macro && info.macro.name === 'UINTERFACE' && this.classes.has('I' + rest)) return 'I' + rest;
    if (name[0] === 'I') { const u = this.classes.get('U' + rest); if (u && u.macro && u.macro.name === 'UINTERFACE') return 'U' + rest; }
    return null;
  }

  moduleOf(file) {
    const dir = path.dirname(file.abs);
    if (this.moduleCache.has(dir)) return this.moduleCache.get(dir);
    const stop = this.projectRoot ? path.dirname(this.projectRoot) : path.dirname(this.root);
    let cur = dir, found = null;
    for (let i = 0; i < 12 && cur !== stop; i++) {
      let names = []; try { names = fs.readdirSync(cur); } catch (e) { /* weiter */ }
      const hit = names.find((n) => /\.Build\.cs$/i.test(n));
      if (hit) { found = hit.replace(/\.Build\.cs$/i, ''); break; }
      const parent = path.dirname(cur); if (parent === cur) break; cur = parent;
    }
    this.moduleCache.set(dir, found);
    return found;
  }

  contentDirs() {
    if (!this.projectRoot) return [];
    const out = [];
    const c = path.join(this.projectRoot, 'Content');
    if (fs.existsSync(c)) out.push(c);
    const plugins = path.join(this.projectRoot, 'Plugins');
    try {
      for (const ent of fs.readdirSync(plugins, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue;
        const pc = path.join(plugins, ent.name, 'Content');
        if (fs.existsSync(pc)) out.push(pc);
      }
    } catch (e) { /* keine Plugins */ }
    return out;
  }
}

module.exports = { Project, findUp, toPosix, SOURCE_EXT };
