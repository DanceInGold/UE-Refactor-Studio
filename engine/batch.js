'use strict';
// Batch tools that work on many symbols at once:
//   - randomise every function name in the project (or in a chosen set of files)
//   - strip every comment out of the source files
// Both reuse the single-symbol analysis (engine/analyze.js) and its rename plan
// (engine/rename.js) so the same cross-file guarantees apply: usages in every file,
// reflected string references, _Implementation/_Validate/Execute_ variants and the
// core redirects that keep Blueprints working are all handled exactly as for one rename.
const { T } = require('./i18n');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const A = require('./analyze');
const BP = require('./blueprint');
const { validateName } = require('./rules');
const { renameBlock } = require('./rules');
const { buildPlan, applyEdits } = require('./rename');
const { writeText, readText } = require('./textio');

// ---------------------------------------------------------------- collect functions

// Every function symbol that can be renamed here, plus the ones that are deliberately left
// alone and why. One entry per symbol (a function family that spans several files still
// counts once). Constructors, destructors and operators are not functions with a free name.
// Left alone are functions whose name is fixed from outside:
//   - overrides of engine functions (BeginPlay, SetupPlayerInputComponent, NativeConstruct, …),
//     with or without the keyword "override" – renamed, the engine would no longer call them
//   - AnimNotify_… functions, which animation notifies call by their name
//   - console commands (UFUNCTION(Exec)), whose name is what gets typed into the console
function collectFunctions(P, opts) {
  opts = opts || {};
  const fileFilter = opts.fileIds ? new Set(opts.fileIds) : null;
  const includeFree = opts.includeFree !== false; // free functions on by default
  const seen = new Map(); // symbol id -> symbol
  const skipped = [];
  const consider = (sym, declFile) => {
    if (!sym || seen.has(sym.id)) return;
    if (sym.kind !== 'function' && sym.kind !== 'freeFunction') return;
    if (sym.kind === 'freeFunction' && !includeFree) return;
    // Keep it only when its declaration lives in the chosen files.
    if (fileFilter && !(declFile && fileFilter.has(declFile.id))) return;
    seen.set(sym.id, null);
    const skip = (reason, group) => skipped.push({ name: sym.name, owner: sym.owner || null, reason, group });
    if (sym.kind === 'function' && sym.engineOverride) return skip(T('They override engine functions. With a new name the engine would no longer call them.'), 'engine');
    if (renameBlock(P, sym)) return skip(renameBlock(P, sym), 'blocked');
    if (/^AnimNotify_/.test(sym.name)) return skip(T('Animation notifies call these functions by their name.'), 'notify');
    if (sym.macro && sym.macro.specs && sym.macro.specs.has('exec')) return skip(T('Console commands: the name is what is typed into the console.'), 'exec');
    seen.set(sym.id, sym);
  };
  for (const f of P.files) {
    const m = f.model;
    for (const fn of m.functions) {
      if (fn.isCtor || fn.isDtor || fn.isOperator) continue;
      // The definition of a known declaration is reached through its declaration; skip the dup.
      if (fn.owner && !fn.inClass && P.classes.has(fn.owner) && P.declares(fn.owner, fn.name)) continue;
      const sym = fn.owner ? A.memberSymbol(P, fn.owner, fn.name) : A.globalSymbol(P, fn.name);
      consider(sym, f);
    }
  }
  return { syms: Array.from(seen.values()).filter(Boolean), skipped };
}

// ---------------------------------------------------------------- random names

const ADJ = ['swift', 'bright', 'calm', 'bold', 'keen', 'lucid', 'nimble', 'quiet', 'vivid', 'warm', 'brave', 'clever',
  'eager', 'fair', 'gentle', 'honest', 'jolly', 'merry', 'noble', 'proud', 'rapid', 'sharp', 'solid', 'spry', 'steady',
  'stout', 'sunny', 'trusty', 'witty', 'zesty', 'amber', 'azure', 'coral', 'crimson', 'golden', 'ivory', 'jade', 'scarlet'];
const NOUN = ['harbor', 'meadow', 'summit', 'river', 'canyon', 'ember', 'falcon', 'otter', 'willow', 'cedar', 'maple',
  'quartz', 'granite', 'basalt', 'comet', 'nebula', 'photon', 'cipher', 'vector', 'matrix', 'anchor', 'beacon', 'lantern',
  'compass', 'engine', 'piston', 'turbine', 'circuit', 'lattice', 'prism', 'signal', 'token', 'thistle', 'badger', 'heron',
  'marlin', 'puffin', 'raven', 'sparrow', 'walrus'];

function makeRng(seed) {
  // xorshift32, seeded from a string – deterministic so a preview matches its apply.
  let s = 0;
  const str = String(seed == null ? crypto.randomBytes(4).readUInt32LE(0) : seed);
  for (let i = 0; i < str.length; i++) s = (s * 31 + str.charCodeAt(i)) | 0;
  s = s || 0x9e3779b9;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s |= 0;
    return ((s >>> 0) / 0x100000000);
  };
}

const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);

// A PascalCase random function name that passes validation and does not clash with
// anything already in the project or any name we have already handed out.
function randomNameFor(P, sym, rng, taken, occs) {
  for (let attempt = 0; attempt < 400; attempt++) {
    const a = ADJ[Math.floor(rng() * ADJ.length)];
    const n = NOUN[Math.floor(rng() * NOUN.length)];
    let name = cap(a) + cap(n);
    // widen the space as attempts grow so we never get stuck on a small project
    if (attempt > 40) name += (Math.floor(rng() * 9000) + 1000);
    if (name === sym.name || taken.has(name.toLowerCase())) continue;
    const v = validateName(P, sym, name, occs);
    if (!v.ok) continue;
    return name;
  }
  return null;
}

// ---------------------------------------------------------------- plan merging

// Merge several single-symbol plans (from buildPlan) into one plan that applyBatch
// can execute as a single backup. Edits never legitimately overlap between two
// different functions, but we guard against it deterministically all the same.
function mergePlans(plans) {
  const perFile = new Map();
  const fileRenames = [];
  const problems = [];
  const redirectLines = new Map(); // iniPath -> ordered unique lines
  let count = 0;
  for (const p of plans) {
    for (const pr of p.problems) problems.push(pr);
    for (const [fileId, edits] of p.perFile) {
      if (!perFile.has(fileId)) perFile.set(fileId, []);
      const list = perFile.get(fileId);
      for (const e of edits) list.push(e);
    }
    for (const r of p.fileRenames) fileRenames.push(r);
    if (p.redirect && p.redirect.iniPath) {
      if (!redirectLines.has(p.redirect.iniPath)) redirectLines.set(p.redirect.iniPath, []);
      const arr = redirectLines.get(p.redirect.iniPath);
      if (!arr.includes(p.redirect.line)) arr.push(p.redirect.line);
    }
  }
  // sort + drop overlaps per file (defensive; also makes applyEdits valid)
  for (const [fileId, edits] of perFile) {
    edits.sort((a, b) => a.start - b.start || a.end - b.end);
    const clean = [];
    for (const e of edits) {
      const prev = clean[clean.length - 1];
      if (prev && e.start < prev.end) { if (e.start === prev.start && e.end === prev.end && e.text === prev.text) continue; problems.push(T('Two changes overlap in the same place and were skipped.')); continue; }
      clean.push(e); count++;
    }
    perFile.set(fileId, clean);
  }
  return { perFile, fileRenames, problems, redirectLines, count };
}

// ---------------------------------------------------------------- randomise

// Build the whole randomisation as a preview/plan. Returns a plan object plus a
// human-readable mapping (old -> new) for the UI.
function buildRandomPlan(P, opts) {
  opts = opts || {};
  const found = collectFunctions(P, opts);
  const syms = found.syms;
  const rng = makeRng(opts.seed);
  const taken = new Set(); // lower-cased new names handed out so far
  // also reserve every existing function/type name so a new name never collides
  const mapping = [];
  const plans = [];
  const skipped = found.skipped.slice();
  const uncertain = []; // places that might mean one of the functions but cannot be told for sure – they keep the old name
  for (const sym of syms) {
    const occs = A.analyze(P, sym);
    const newName = randomNameFor(P, sym, rng, taken, occs);
    if (!newName) { skipped.push({ name: sym.name, owner: sym.owner || null, reason: T('No free random name was found.'), group: 'noname' }); continue; }
    for (const o of occs) {
      if (o.checked || o.level !== 'possible' || o.category !== 'code') continue;
      uncertain.push({ name: sym.name, newName, rel: o.rel || (P.fileById(o.fileId) || {}).rel, line: o.line, text: o.lineText || '', category: o.category, why: o.reason || '' });
    }
    taken.add(newName.toLowerCase());
    const redirect = opts.addRedirect ? BP.redirectFor(P, sym, newName) : null;
    const plan = buildPlan(P, sym, newName, occs, null, redirect, { selected: null, renameFiles: false, addRedirect: !!opts.addRedirect });
    plans.push(plan);
    mapping.push({ id: sym.id, oldName: sym.name, newName, owner: sym.owner || null, reflected: !!sym.macro, redirect: redirect ? redirect.line : null });
  }
  const merged = mergePlans(plans);
  return { kind: 'randomize', merged, mapping, skipped, uncertain, total: syms.length };
}

// ---------------------------------------------------------------- strip comments

// A deletion edit for every comment in the chosen files. Line comments take the
// preceding run of spaces/tabs with them (and the whole line's newline when the
// comment is the only thing on the line) so no trailing whitespace or blank stub
// is left behind. Block comments are removed in place; a block comment alone on
// its line(s) takes the line with it. Code and strings are never touched – the
// lexer already told comments apart from string literals.
function buildStripCommentsPlan(P, opts) {
  opts = opts || {};
  const fileFilter = opts.fileIds ? new Set(opts.fileIds) : null;
  const keepDoc = !!opts.keepDoc; // keep /** */ and /// doc comments
  const perFile = new Map();
  let count = 0, files = 0;
  for (const f of P.files) {
    if (f.aux) continue;
    if (fileFilter && !fileFilter.has(f.id)) continue;
    const tok = f.tok, text = tok.text, cs = tok.comments;
    if (!cs.length) continue;
    const edits = [];
    for (let c = 0; c < cs.length / 2; c++) {
      let s = cs[c * 2], e = cs[c * 2 + 1];
      const isDoc = text.startsWith('/**', s) || text.startsWith('/*!', s) || text.startsWith('///', s) || text.startsWith('//!', s);
      if (keepDoc && isDoc) continue;
      // line start of the first line this comment sits on
      let ls = s;
      while (ls > 0 && text.charCodeAt(ls - 1) !== 10) ls--;
      const before = text.slice(ls, s); // what is on the line in front of the comment
      const lineBlank = /^[ \t]*$/.test(before);
      // eat leading whitespace directly before the comment
      let ds = s;
      while (ds > ls && (text.charCodeAt(ds - 1) === 32 || text.charCodeAt(ds - 1) === 9)) ds--;
      let de = e;
      // what follows the comment on its last line
      let le = e;
      while (le < text.length && text.charCodeAt(le) !== 10) le++;
      const after = text.slice(e, le);
      const tailBlank = /^[ \t]*$/.test(after);
      if (lineBlank && tailBlank) {
        // comment occupies whole line(s): remove the line(s) including the final newline
        ds = ls;
        de = le < text.length ? le + 1 : le;
      } else if (tailBlank) {
        // code before, nothing after: drop trailing whitespace up to the newline too
        de = le;
      }
      edits.push({ start: ds, end: de, text: '', category: 'comment' });
    }
    if (edits.length) { perFile.set(f.id, edits); count += edits.length; files++; }
  }
  // sort + merge any adjacent/overlapping deletions per file
  for (const [fileId, edits] of perFile) {
    edits.sort((a, b) => a.start - b.start);
    const clean = [];
    for (const e of edits) {
      const prev = clean[clean.length - 1];
      if (prev && e.start <= prev.end) { prev.end = Math.max(prev.end, e.end); continue; }
      clean.push(e);
    }
    perFile.set(fileId, clean);
  }
  return { kind: 'stripComments', perFile, count, files };
}

// ---------------------------------------------------------------- preview

// A compact before/after preview (first N changed lines per file) for either plan.
function preview(P, plan, limit) {
  limit = limit || 600;
  const files = [];
  let shown = 0;
  const entries = plan.kind === 'randomize' ? plan.merged.perFile : plan.perFile;
  for (const [fileId, edits] of entries) {
    const file = P.fileById(fileId); if (!file) continue;
    const text = file.tok.text;
    const after = applyEdits(text, edits);
    files.push({ rel: file.rel, edits: edits.length, sample: sampleLines(text, after, edits, () => { if (shown >= limit) return false; shown++; return true; }) });
  }
  files.sort((a, b) => (a.rel < b.rel ? -1 : 1));
  const out = { kind: plan.kind, fileCount: files.length, files };
  if (plan.kind === 'randomize') {
    out.count = plan.merged.count;
    out.total = plan.total;
    out.mapping = plan.mapping;
    out.skipped = plan.skipped;
    out.uncertain = plan.uncertain;
    out.problems = plan.merged.problems;
    out.redirectCount = Array.from(plan.merged.redirectLines.values()).reduce((n, a) => n + a.length, 0);
  } else {
    out.count = plan.count;
  }
  return out;
}

// Pull the changed lines out of a file for the preview. Deletions shift offsets,
// so we track a running delta between the original and the rewritten text.
function sampleLines(before, after, edits, budget) {
  const lines = [];
  let delta = 0;
  for (const e of edits) {
    if (!budget()) break;
    // the original line(s) the edit touches
    let ls = e.start; while (ls > 0 && before.charCodeAt(ls - 1) !== 10) ls--;
    let le = e.end; while (le < before.length && before.charCodeAt(le) !== 10) le++;
    const beforeLine = before.slice(ls, le).replace(/\r$/, '');
    // same span in the rewritten text
    const aStart = ls + delta;
    const editDelta = e.text.length - (e.end - e.start);
    let ae = aStart + (beforeLine.length) + editDelta;
    if (ae < aStart) ae = aStart;
    let afterLine = after.slice(aStart, Math.min(after.length, ae)).split('\n')[0].replace(/\r$/, '');
    delta += editDelta;
    const lineNo = (before.slice(0, ls).match(/\n/g) || []).length + 1;
    lines.push({ line: lineNo, before: beforeLine, after: afterLine });
  }
  return lines;
}

// ---------------------------------------------------------------- apply

// Execute a batch plan under a single backup, with full rollback on failure.
function applyBatchPlan(P, plan, backups, label, extraFiles) {
  const perFile = plan.kind === 'randomize' ? plan.merged.perFile : plan.perFile;
  const fileRenames = plan.kind === 'randomize' ? plan.merged.fileRenames : [];
  const redirectLines = plan.kind === 'randomize' ? plan.merged.redirectLines : new Map();
  const problems = plan.kind === 'randomize' ? plan.merged.problems : [];
  if (problems.length) throw new Error(problems[0]);

  // 1. nothing to do?
  if (!perFile.size && !fileRenames.length) throw new Error(T('There is nothing to change.'));

  // 2. does the state on disk still match what was analysed?
  for (const fileId of perFile.keys()) {
    const file = P.fileById(fileId);
    if (!file) throw new Error(T('An affected file no longer exists. Please rescan.'));
    let cur; try { cur = readText(file.abs); } catch (e) { throw new Error(file.rel + (' ' + T('cannot be read.'))); }
    if (cur.hash !== file.hash) throw new Error(file.rel + (' ' + T('has changed since the analysis. Please rescan and review the preview again.')));
    try { fs.accessSync(file.abs, fs.constants.W_OK); } catch (e) { throw new Error(file.rel + (' ' + T('is read-only (possibly locked by version control).'))); }
  }

  // 3. backup: every source file plus the ini files that get a redirect
  const snapshot = P.snapshotFiles(), inSnapshot = new Set(snapshot);
  const extraSet = new Set(extraFiles || []);
  for (const ini of redirectLines.keys()) extraSet.add(ini);
  for (const fileId of perFile.keys()) { const f = P.fileById(fileId); if (!inSnapshot.has(f.abs)) extraSet.add(f.abs); }
  const backup = backups.create({
    root: P.root, files: snapshot, extra: Array.from(extraSet), kind: 'batch', label,
    detail: plan.kind === 'randomize'
      ? (plan.mapping.length + (' ' + T('functions renamed'))) + ', ' + perFile.size + (' ' + T('files'))
      : (plan.count + (' ' + T('comments removed'))) + ', ' + perFile.size + (' ' + T('files')),
  });

  // 4. execute; roll back on any failure
  try {
    for (const [fileId, edits] of perFile) {
      const file = P.fileById(fileId);
      writeText(file.abs, applyEdits(file.tok.text, edits), file.enc);
    }
    const { addRedirectLine, renameFile } = require('./rename');
    for (const r of fileRenames) renameFile(r.from, r.to);
    let redirects = 0;
    for (const [ini, lines] of redirectLines) for (const line of lines) { const r = addRedirectLine(ini, line); if (r.changed) redirects++; }
    return { backupId: backup.id, files: perFile.size, count: plan.kind === 'randomize' ? plan.mapping.length : plan.count, redirects };
  } catch (err) {
    try { backups.restore(backup.id, [], { noSafety: true }); } catch (e2) { /* backup stays for manual restore */ }
    const e = new Error((T('The change failed and was rolled back:') + ' ') + err.message);
    e.backupId = backup.id; throw e;
  }
}

module.exports = { collectFunctions, buildRandomPlan, buildStripCommentsPlan, preview, applyBatchPlan };
