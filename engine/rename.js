'use strict';
// Baut aus den ausgewählten Fundstellen einen Änderungsplan, zeigt ihn als Vorher/Nachher
// und führt ihn aus: Backup -> Dateien schreiben -> Dateien umbenennen -> Core Redirect.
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
  for (const o of occs) {
    if (o.category === 'include' || o.level === 'excluded') continue;
    const on = selected ? selected.has(o.id) : o.checked;
    if (!on) continue;
    add(o.fileId, o.start, o.end, o.variant.make(newName), o.category); count++;
  }
  const fileRenames = [];
  const problems = [];
  if (opts.renameFiles && fileInfo) {
    const newBase = stripPrefix(sym.kind === 'interface' ? 'I' + newName.slice(1) : newName);
    if (newBase !== fileInfo.base) {
      for (const f of fileInfo.files) {
        const file = P.fileById(f.fileId); if (!file) continue;
        const to = path.join(path.dirname(file.abs), newBase + f.ext);
        const clash = fs.existsSync(to) && to.toLowerCase() !== file.abs.toLowerCase();
        if (clash) problems.push('Die Datei ' + path.basename(to) + ' existiert bereits.');
        fileRenames.push({ fileId: f.fileId, from: file.abs, to, fromRel: file.rel, toRel: path.relative(P.root, to).split(path.sep).join('/') });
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
  const useRedirect = !!(opts.addRedirect && redirect && redirect.iniPath);
  return { symId: sym.id, oldName: sym.name, newName, perFile, fileRenames, redirect: useRedirect ? redirect : null, count, problems };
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
    files.push({ fileId, rel: file.rel, toRel: ren ? ren.toRel : null, edits: edits.length, lines });
  }
  for (const r of plan.fileRenames) if (!plan.perFile.has(r.fileId)) files.push({ fileId: r.fileId, rel: r.fromRel, toRel: r.toRel, edits: 0, lines: [] });
  files.sort((a, b) => (a.rel < b.rel ? -1 : 1));
  return {
    oldName: plan.oldName, newName: plan.newName, count: plan.count, fileCount: plan.perFile.size, files,
    fileRenames: plan.fileRenames.map((r) => ({ fromRel: r.fromRel, toRel: r.toRel })),
    redirect: plan.redirect ? { line: plan.redirect.line, iniPath: plan.redirect.iniPath, note: plan.redirect.note } : null,
    problems: plan.problems,
  };
}

function addRedirectLine(iniPath, line) {
  let text = '', enc = 'utf8', existed = false;
  if (fs.existsSync(iniPath)) { const d = decode(fs.readFileSync(iniPath)); text = d.text; enc = d.enc; existed = true; }
  if (text.includes(line)) return { changed: false, existed };
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = text.length ? text.split(/\r?\n/) : [];
  const head = lines.findIndex((l) => /^\s*\[CoreRedirects\]\s*$/i.test(l));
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
  if (from.toLowerCase() === to.toLowerCase() && from !== to) { // nur Groß-/Kleinschreibung
    const tmp = from + '.uers-rename';
    fs.renameSync(from, tmp); fs.renameSync(tmp, to);
  } else fs.renameSync(from, to);
}

function applyPlan(P, plan, backups, label, extraFiles) {
  if (plan.problems.length) throw new Error(plan.problems[0]);
  // 1. Stimmt der Stand auf der Platte noch mit dem analysierten überein?
  for (const fileId of plan.perFile.keys()) {
    const file = P.fileById(fileId);
    if (!file) throw new Error('Eine betroffene Datei ist nicht mehr vorhanden. Bitte neu einlesen.');
    let cur; try { cur = readText(file.abs); } catch (e) { throw new Error(file.rel + ' kann nicht gelesen werden.'); }
    if (cur.hash !== file.hash) throw new Error(file.rel + ' wurde seit der Analyse geändert. Bitte neu einlesen und die Vorschau erneut prüfen.');
    try { fs.accessSync(file.abs, fs.constants.W_OK); } catch (e) { throw new Error(file.rel + ' ist schreibgeschützt (eventuell durch die Versionsverwaltung gesperrt).'); }
  }
  // 2. Backup
  const extra = (plan.redirect ? [plan.redirect.iniPath] : []).concat(extraFiles || []);
  const created = plan.fileRenames.map((r) => r.toRel);
  const backup = backups.create({
    root: P.root, files: P.files.map((f) => f.abs), extra, created, kind: 'rename', label,
    detail: plan.count + (plan.count === 1 ? ' Stelle' : ' Stellen') + ' in ' + plan.perFile.size + (plan.perFile.size === 1 ? ' Datei' : ' Dateien') +
      (plan.fileRenames.length ? ', ' + plan.fileRenames.length + ' Dateien umbenannt' : '') + (plan.redirect ? ', Core Redirect' : ''),
  });
  // 3. Ausführen; bei einem Fehler wird der gesicherte Stand sofort zurückgespielt
  try {
    for (const [fileId, edits] of plan.perFile) {
      const file = P.fileById(fileId);
      writeText(file.abs, applyEdits(file.tok.text, edits), file.enc);
    }
    for (const r of plan.fileRenames) renameFile(r.from, r.to);
    let redirectResult = null;
    if (plan.redirect) redirectResult = addRedirectLine(plan.redirect.iniPath, plan.redirect.line);
    return { backupId: backup.id, count: plan.count, files: plan.perFile.size, renamed: plan.fileRenames.length, redirect: redirectResult };
  } catch (err) {
    try { backups.restore(backup.id, [], { noSafety: true }); } catch (e2) { /* Backup bleibt für manuelles Wiederherstellen erhalten */ }
    const e = new Error('Die Änderung ist fehlgeschlagen und wurde zurückgenommen: ' + err.message);
    e.backupId = backup.id; throw e;
  }
}

module.exports = { buildPlan, previewPlan, applyPlan, applyEdits, addRedirectLine };
