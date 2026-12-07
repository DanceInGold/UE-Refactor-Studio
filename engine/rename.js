'use strict';
// Builds a change plan from the selected occurrences, shows it as before/after
// and executes it: backup -> rename folders -> write files -> rename files -> core redirect.
const { T } = require('./i18n');
const fs = require('fs');
const path = require('path');
const { readText, writeText, decode, encode, writeAtomic } = require('./textio');
const { lineOf } = require('./lexer');
const { stripPrefix } = require('./analyze');

function buildPlan(P, sym, newName, occs, fileInfo, redirect, opts) {
  const selected = opts.selected ? new Set(opts.selected) : null;
  const perFile = new Map();
  const add = (fileId, start, end, text, category) => {
    if (!perFile.has(fileId)) perFile.set(fileId, []);
    perFile.get(fileId).push({ start, end, text, category });
  };
  let count = 0;
  const fileRenames = [];
  const dirRenames = [];
  const problems = [];
  const relOf = (abs) => path.relative(P.root, abs).split(path.sep).join('/');
  const pushFileRename = (file, toName) => {
    const to = path.join(path.dirname(file.abs), toName);
    if (fs.existsSync(to) && to.toLowerCase() !== file.abs.toLowerCase()) problems.push((T('The file') + ' ') + path.basename(to) + (' ' + T('already exists.')));
    fileRenames.push({ fileId: file.id, from: file.abs, to, fromRel: file.rel, toRel: relOf(to) });
  };
  for (const o of occs) {
    if (o.category === 'include' || o.level === 'excluded') continue;
    const on = o.locked || (selected ? selected.has(o.id) : o.checked);
    if (!on) continue;
    if (o.category === 'file') { // the file itself (file rename symbol, or a module's Build.cs)
      const file = P.fileById(o.fileId);
      if (file) pushFileRename(file, o.fileTo ? o.fileTo(newName) : newName + path.extname(file.name));
      continue;
    }
    if (o.category === 'dir') { // a module folder
      const to = path.join(path.dirname(o.dirAbs), o.variant.make(newName));
      if (fs.existsSync(to) && to.toLowerCase() !== o.dirAbs.toLowerCase()) problems.push(T('The folder {0} already exists.', relOf(to)));
      dirRenames.push({ from: o.dirAbs, to, fromRel: relOf(o.dirAbs), toRel: relOf(to) });
      continue;
    }
    add(o.fileId, o.start, o.end, o.variant.make(newName), o.category); count++;
  }
  if (opts.renameFiles && fileInfo) {
    const newBase = stripPrefix(sym.kind === 'interface' ? 'I' + newName.slice(1) : newName);
    if (newBase !== fileInfo.base) {
      for (const f of fileInfo.files) {
        const file = P.fileById(f.fileId);
        if (file) pushFileRename(file, newBase + f.ext);
      }
      for (const inc of fileInfo.includes) { add(inc.fileId, inc.start, inc.end, newBase, 'include'); count++; }
    }
  }
  for (const [fileId, edits] of perFile) {
    edits.sort((a, b) => a.start - b.start);
    const clean = [];
    for (const e of edits) { if (clean.length && e.start < clean[clean.length - 1].end) continue; clean.push(e); }
    perFile.set(fileId, clean);
  }
  // where a renamed file ends up once the folders have moved as well
  const finalRel = (rel) => {
    for (const d of dirRenames) if (rel === d.fromRel || rel.startsWith(d.fromRel + '/')) return d.toRel + rel.slice(d.fromRel.length);
    return rel;
  };
  for (const r of fileRenames) r.finalRel = finalRel(r.toRel);
  const useRedirect = !!(opts.addRedirect && redirect && redirect.iniPath);
  return { symId: sym.id, oldName: sym.name, newName, perFile, fileRenames, dirRenames, finalRel, redirect: useRedirect ? redirect : null, count, problems };
}

function applyEdits(text, edits) {
  let out = '', last = 0;
  for (const e of edits) { out += text.slice(last, e.start) + e.text; last = e.end; }
  return out + text.slice(last);
}

function previewPlan(P, plan) {
  const files = [];
  for (const [fileId, edits] of plan.perFile) {
    const file = P.fileById(fileId); if (!file) continue;
    const tok = file.tok, text = tok.text;
    const byLine = new Map();
    for (const e of edits) { const ln = lineOf(tok, e.start); if (!byLine.has(ln)) byLine.set(ln, []); byLine.get(ln).push(e); }
    const lines = [];
    for (const [ln, es] of Array.from(byLine).sort((a, b) => a[0] - b[0])) {
      const ls = tok.lineStarts[ln];
      let le = ln + 1 < tok.lineStarts.length ? tok.lineStarts[ln + 1] - 1 : text.length;
      if (text.charCodeAt(le - 1) === 13) le--;
      const before = text.slice(ls, le);
      let after = '', last = ls; const rb = [], ra = [];
      for (const e of es) {
        if (e.end > le) continue;
        after += text.slice(last, e.start);
        rb.push([e.start - ls, e.end - ls]); ra.push([after.length, after.length + e.text.length]);
        after += e.text; last = e.end;
      }
      after += text.slice(last, le);
      lines.push({ line: ln + 1, before, after, rb, ra });
    }
    const ren = plan.fileRenames.find((r) => r.fileId === fileId);
    files.push({ fileId, rel: file.rel, toRel: ren ? ren.finalRel : null, edits: edits.length, lines });
  }
  for (const r of plan.fileRenames) if (!plan.perFile.has(r.fileId)) files.push({ fileId: r.fileId, rel: r.fromRel, toRel: r.finalRel, edits: 0, lines: [] });
  files.sort((a, b) => (a.rel < b.rel ? -1 : 1));
  return {
    oldName: plan.oldName, newName: plan.newName, count: plan.count, fileCount: plan.perFile.size, files,
    fileRenames: plan.fileRenames.map((r) => ({ fromRel: r.fromRel, toRel: r.finalRel })),
    dirRenames: plan.dirRenames.map((d) => ({ fromRel: d.fromRel, toRel: d.toRel })),
    redirect: plan.redirect ? { line: plan.redirect.line, iniPath: plan.redirect.iniPath, note: plan.redirect.note } : null,
    problems: plan.problems,
  };
}

// A plain "+XRedirects=(OldName="…",NewName="…")" line; anything with further fields (ValueChanges, …) is left alone.
function parseRedirect(line) {
  const m = /^\s*\+(\w+Redirects)\s*=\s*\(\s*OldName\s*=\s*"([^"]*)"\s*,\s*NewName\s*=\s*"([^"]*)"\s*\)\s*$/i.exec(line);
  return m ? { type: m[1].toLowerCase(), from: m[2], to: m[3] } : null;
}

function addRedirectLine(iniPath, line) {
  let text = '', enc = 'utf8', existed = false;
  if (fs.existsSync(iniPath)) { const d = decode(fs.readFileSync(iniPath)); text = d.text; enc = d.enc; existed = true; }
  if (text.includes(line)) return { changed: false, existed };
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = text.length ? text.split(/\r?\n/) : [];
  const head = lines.findIndex((l) => /^\s*\[CoreRedirects\]\s*$/i.test(l));
  // Redirects are not reliably followed in a chain. If A was renamed to B earlier and B now becomes C,
  // an asset that still says A can end up at B, which no longer exists. So the older redirect is
  // pointed straight at the new name (A→C), and one that would lead back to itself (A→B, then B→A) is dropped.
  const now = parseRedirect(line);
  if (now && head >= 0) {
    for (let i = head + 1; i < lines.length && !/^\s*\[/.test(lines[i]); i++) {
      const old = parseRedirect(lines[i]);
      if (!old || old.type !== now.type || old.to.toLowerCase() !== now.from.toLowerCase()) continue;
      if (old.from.toLowerCase() === now.to.toLowerCase()) { lines.splice(i, 1); i--; continue; }
      lines[i] = lines[i].replace(/(NewName\s*=\s*")[^"]*(")/i, (m, a, b) => a + now.to + b);
    }
  }
  if (head < 0) {
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
    if (lines.length) lines.push('');
    lines.push('[CoreRedirects]', line, '');
  } else {
    let end = head + 1;
    while (end < lines.length && !/^\s*\[/.test(lines[end])) end++;
    let ins = end;
    while (ins > head + 1 && lines[ins - 1].trim() === '') ins--;
    lines.splice(ins, 0, line);
  }
  fs.mkdirSync(path.dirname(iniPath), { recursive: true });
  writeAtomic(iniPath, encode(lines.join(eol), enc));
  return { changed: true, existed };
}

function renameFile(from, to) {
  if (from.toLowerCase() === to.toLowerCase() && from !== to) { // letter case only
    const tmp = from + '.uers-rename';
    fs.renameSync(from, tmp); fs.renameSync(tmp, to);
  } else fs.renameSync(from, to);
}

function renameDir(from, to) {
  try { renameFile(from, to); }
  catch (e) {
    // Windows refuses to rename a folder while a program has a file in it open
    if (['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(e.code)) throw new Error(T('The folder {0} could not be renamed because another program is using it. Close the Unreal Editor, your IDE and any file manager window showing the folder, then try again.', path.basename(from)));
    throw e;
  }
}

function applyPlan(P, plan, backups, label, extraFiles) {
  if (plan.problems.length) throw new Error(plan.problems[0]);
  // 1. Does the state on disk still match what was analysed?
  for (const fileId of plan.perFile.keys()) {
    const file = P.fileById(fileId);
    if (!file) throw new Error(T('An affected file no longer exists. Please rescan.'));
    let cur; try { cur = readText(file.abs); } catch (e) { throw new Error(file.rel + (' ' + T('cannot be read.'))); }
    if (cur.hash !== file.hash) throw new Error(file.rel + (' ' + T('has changed since the analysis. Please rescan and review the preview again.')));
    try { fs.accessSync(file.abs, fs.constants.W_OK); } catch (e) { throw new Error(file.rel + (' ' + T('is read-only (possibly locked by version control).'))); }
  }
  for (const d of plan.dirRenames) if (!fs.existsSync(d.from)) throw new Error(T('The folder {0} no longer exists. Please rescan.', d.fromRel));
  // 2. Backup: all sources and build rules below the folder, plus every edited file outside of it
  const snapshot = P.snapshotFiles(), inSnapshot = new Set(snapshot);
  const extraSet = new Set((plan.redirect ? [plan.redirect.iniPath] : []).concat(extraFiles || []));
  for (const fileId of plan.perFile.keys()) { const f = P.fileById(fileId); if (!inSnapshot.has(f.abs)) extraSet.add(f.abs); }
  for (const r of plan.fileRenames) if (!inSnapshot.has(r.from)) extraSet.add(r.from);
  const created = plan.fileRenames.map((r) => r.finalRel);
  const backup = backups.create({
    root: P.root, files: snapshot, extra: Array.from(extraSet), created, kind: 'rename', label,
    dirRenames: plan.dirRenames.map((d) => ({ from: d.fromRel, to: d.toRel })),
    detail: plan.count + (plan.count === 1 ? (' ' + T('place')) : (' ' + T('places'))) + ' in ' + plan.perFile.size + (plan.perFile.size === 1 ? (' ' + T('file')) : (' ' + T('files'))) +
      (plan.fileRenames.length ? ', ' + plan.fileRenames.length + (' ' + T('files renamed')) : '') + (plan.dirRenames.length ? T(', folder renamed') : '') + (plan.redirect ? T(', core redirect') : ''),
  });
  // 3. Execute; on failure the saved state is restored immediately
  try {
    // Folders first: if one is locked by another program, this fails before any file has been touched.
    for (const d of plan.dirRenames) renameDir(d.from, d.to);
    const moved = (abs) => {
      for (const d of plan.dirRenames) if (abs.startsWith(d.from + path.sep)) return d.to + abs.slice(d.from.length);
      return abs;
    };
    for (const [fileId, edits] of plan.perFile) {
      const file = P.fileById(fileId);
      writeText(moved(file.abs), applyEdits(file.tok.text, edits), file.enc);
    }
    for (const r of plan.fileRenames) renameFile(moved(r.from), moved(r.to));
    let redirectResult = null;
    if (plan.redirect) redirectResult = addRedirectLine(plan.redirect.iniPath, plan.redirect.line);
    return { backupId: backup.id, count: plan.count, files: plan.perFile.size, renamed: plan.fileRenames.length, folders: plan.dirRenames.length, redirect: redirectResult };
  } catch (err) {
    try { backups.restore(backup.id, [], { noSafety: true }); } catch (e2) { /* the backup stays available for manual restore */ }
    const e = new Error((T('The change failed and was rolled back:') + ' ') + err.message);
    e.backupId = backup.id; throw e;
  }
}

module.exports = { buildPlan, previewPlan, applyPlan, applyEdits, addRedirectLine, renameFile };
