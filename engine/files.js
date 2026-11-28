'use strict';
// File renames: a source file (and its partner with the same base name, e.g. MyActor.h + MyActor.cpp)
// is a symbol of its own. Renaming it adjusts every #include that refers to it,
// including the "MyActor.generated.h" include that UnrealHeaderTool derives from the header name.
const path = require('path');
const { T } = require('./i18n');

const stem = (name) => path.basename(name, path.extname(name));
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

function fileSymbol(P, base) {
  const lower = String(base).toLowerCase();
  const files = P.files.filter((f) => stem(f.name).toLowerCase() === lower);
  if (!files.length) return null;
  const name = stem(files[0].name);
  return {
    id: 'f:' + name, kind: 'file', name, owner: null, decls: [], rootDecl: null, macro: null, declared: true,
    variants: [{ text: name, make: (n) => n }], files,
  };
}

function fileSymbolForInclude(P, includePath) {
  const bn = includePath.split(/[\\/]/).pop();
  const m = /^(.*?)(\.generated)?\.[A-Za-z]+$/.exec(bn);
  return m ? fileSymbol(P, m[1]) : null;
}

function analyzeFile(P, sym) {
  const { lineInfo } = require('./analyze');
  const occs = [];
  const lower = sym.name.toLowerCase();
  for (const f of sym.files) {
    occs.push({
      id: 'file:' + f.id, fileId: f.id, rel: f.rel, start: 0, end: 0, line: 1, col: 0, lineText: f.rel,
      category: 'file', level: 'certain', reason: T('This file is renamed'), role: path.extname(f.name), checked: true, title: f.name,
      variant: { text: sym.name, make: (n) => n },
    });
  }
  for (const f of P.files) {
    for (const inc of f.tok.includes) {
      const bn = inc.path.split(/[\\/]/).pop();
      const m = /^(.*?)(\.generated)?\.[A-Za-z]+$/.exec(bn);
      if (!m || m[1].toLowerCase() !== lower) continue;
      const start = inc.end - bn.length;
      const li = lineInfo(f, start);
      occs.push({
        id: f.id + ':' + start, fileId: f.id, rel: f.rel, start, end: start + m[1].length, line: li.line, col: li.col, lineText: li.lineText,
        category: 'code', level: 'certain', checked: true, role: T('Include'),
        reason: m[2] ? T('Generated header – its name always follows the header file') : T('#include of this file'),
        variant: { text: m[1], make: (n) => n },
      });
    }
  }
  occs.sort((a, b) => (a.category === 'file' ? 0 : 1) - (b.category === 'file' ? 0 : 1) || (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : a.start - b.start));
  return occs;
}

function validateFileName(P, sym, name) {
  const msgs = [];
  const err = (text) => msgs.push({ level: 'error', text });
  const done = () => ({ ok: !msgs.some((m) => m.level === 'error'), messages: msgs });
  if (!name) { msgs.push({ level: 'error', text: T('Enter a new file name (without extension).'), quiet: true }); return done(); }
  if (name === sym.name) { msgs.push({ level: 'error', text: T('The new name is the same as the old one.'), quiet: true }); return done(); }
  if (/\.(h|hpp|cpp|inl|cc|cxx)$/i.test(name)) { err(T('Enter the name without the extension – .h and .cpp are kept automatically.')); return done(); }
  const bad = name.replace(/[A-Za-z0-9_\-.]/g, '');
  if (bad) { err(T('Characters not allowed in a source file name:') + ' ' + Array.from(new Set(bad)).map((c) => (c === ' ' ? T('space') : c)).join(' ')); return done(); }
  if (/^\.|\.$/.test(name)) { err(T('A file name must not start or end with a dot.')); return done(); }
  if (RESERVED.test(name)) { err(T('This name is reserved by Windows and cannot be used for a file.')); return done(); }
  if (/\.generated$/i.test(name)) { err(T('The ending .generated is reserved for the headers UnrealHeaderTool creates.')); return done(); }
  if (name.length > 100) msgs.push({ level: 'warn', text: T('Very long file name. Unreal projects quickly hit the Windows path length limit.') });
  const own = new Set(sym.files.map((f) => f.id));
  const lower = name.toLowerCase();
  const clash = P.files.find((f) => !own.has(f.id) && stem(f.name).toLowerCase() === lower);
  if (clash) {
    const sameExt = sym.files.some((f) => path.extname(f.name).toLowerCase() === path.extname(clash.name).toLowerCase());
    if (sameExt) err(T('The project already has a file with this name:') + ' ' + clash.rel + '. ' + T('UnrealHeaderTool requires header names to be unique, and equal .cpp names collide in the build.'));
    else msgs.push({ level: 'warn', text: T('The project already has a file with this base name:') + ' ' + clash.rel });
  }
  if (name.toLowerCase() === sym.name.toLowerCase()) msgs.push({ level: 'info', text: T('Only the letter case changes. Version control on Windows and macOS sometimes misses such renames.') });
  if (!/^[A-Z]/.test(name)) msgs.push({ level: 'warn', text: T('Unreal convention: source files in PascalCase, named like the class without its prefix (AMyActor lives in MyActor.h).') });
  // classes that follow the "file = class name without prefix" convention
  const named = [];
  for (const f of sym.files) for (const c of f.model.classes) if (c.name.slice(1).toLowerCase() === sym.name.toLowerCase() && !named.includes(c.name)) named.push(c.name);
  if (named.length) msgs.push({ level: 'info', text: named.join(', ') + ' ' + T('keeps its name. To rename class and files together, rename the class and leave “Rename the files too” ticked.') });
  return done();
}

function fileFacts(sym) {
  const facts = [{ tone: 'info', text: T('File names are not stored in assets. Blueprints keep working; no core redirect is needed.') }];
  if (sym.files.some((f) => f.isHeader && f.tok.includes.some((i) => /\.generated\.h$/i.test(i.path)))) {
    facts.push({ tone: 'info', text: T('The #include of the .generated.h file is adjusted too – UnrealHeaderTool names it after the header.') });
  }
  facts.push({ tone: 'warn', text: T('After renaming files, regenerate the project files so your IDE and the build pick them up.') });
  return facts;
}

module.exports = { fileSymbol, fileSymbolForInclude, analyzeFile, validateFileName, fileFacts, stem };
