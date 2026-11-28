'use strict';
// Backups: before every change the complete source folder (all scanned source files)
// is stored as a snapshot. Restoring puts this state back and removes
// files that were created by later renames.
const { T } = require('./i18n');
const fs = require('fs');
const path = require('path');

const safeRel = (rel) => !!rel && !path.isAbsolute(rel) && !rel.split(/[\\/]/).includes('..');
const pad = (n, l) => String(n).padStart(l || 2, '0');

function stamp(d) {
  return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()) + '-' + pad(d.getMilliseconds(), 3);
}

class Backups {
  constructor(dir) { this.dir = dir; }

  list() {
    let names = [];
    try { names = fs.readdirSync(this.dir); } catch (e) { return []; }
    const out = [];
    for (const n of names) {
      try {
        const m = JSON.parse(fs.readFileSync(path.join(this.dir, n, 'manifest.json'), 'utf8'));
        out.push(m);
      } catch (e) { /* incomplete folder */ }
    }
    out.sort((a, b) => (a.id < b.id ? 1 : -1));
    return out;
  }

  // opts: { root, files: [abs], extra: [abs], created: [rel], label, detail, kind }
  create(opts) {
    const now = new Date();
    let id = stamp(now), n = 1;
    while (fs.existsSync(path.join(this.dir, id))) id = stamp(now) + '-' + (n++);
    const base = path.join(this.dir, id);
    const tmp = base + '.tmp';
    fs.mkdirSync(path.join(tmp, 'src'), { recursive: true });
    const files = []; let bytes = 0;
    for (const abs of opts.files) {
      const rel = path.relative(opts.root, abs);
      if (!safeRel(rel)) continue;
      const dst = path.join(tmp, 'src', rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(abs, dst);
      bytes += fs.statSync(dst).size;
      files.push(rel.split(path.sep).join('/'));
    }
    const extra = [];
    (opts.extra || []).forEach((abs, i) => {
      const existed = fs.existsSync(abs);
      const stored = existed ? 'extra/' + i + '_' + path.basename(abs) : null;
      if (existed) { fs.mkdirSync(path.join(tmp, 'extra'), { recursive: true }); fs.copyFileSync(abs, path.join(tmp, stored)); }
      extra.push({ abs, stored, existed });
    });
    const manifest = {
      id, createdAt: now.toISOString(), label: opts.label || 'Backup', detail: opts.detail || '', kind: opts.kind || 'manual',
      root: opts.root, files, extra, created: opts.created || [], bytes,
    };
    fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify(manifest, null, 2));
    fs.renameSync(tmp, base);
    return manifest;
  }

  setCreated(id, created) {
    const file = path.join(this.dir, id, 'manifest.json');
    const m = JSON.parse(fs.readFileSync(file, 'utf8'));
    m.created = created;
    fs.writeFileSync(file, JSON.stringify(m, null, 2));
  }

  // Restores the state of a backup. currentFiles: current source files (for the safety backup).
  restore(id, currentFiles, opts) {
    const all = this.list();
    const target = all.find((m) => m.id === id);
    if (!target) throw new Error(T('Backup not found.'));
    const root = target.root;
    const src = path.join(this.dir, id, 'src');
    for (const rel of target.files) if (!fs.existsSync(path.join(src, rel))) throw new Error((T('The backup is incomplete:') + ' ') + rel + (' ' + T('is missing.')));
    // Assets that the editor resaved after this state belong to the rollback as well
    const laterAssets = all.filter((m) => m.id > target.id && m.kind === 'assets' && m.root === root);
    const extraAbs = new Set(target.extra.map((e) => e.abs));
    for (const m of laterAssets) for (const e of m.extra) extraAbs.add(e.abs);
    let safety = null;
    if (!(opts && opts.noSafety)) {
      safety = this.create({
        root, files: currentFiles, extra: Array.from(extraAbs), kind: 'pre-restore',
        label: T('State before restoring'), detail: T('Created automatically before “') + target.label + T('” was restored'),
      });
    }
    const keep = new Set(target.files);
    let restored = 0; const removed = [];
    for (const rel of target.files) {
      if (!safeRel(rel)) continue;
      const dst = path.join(root, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(path.join(src, rel), dst);
      restored++;
    }
    // remove files that were created by this or later renames
    for (const m of all) {
      if (m.id < target.id || m.root !== root || m.kind === 'pre-restore') continue;
      for (const rel of m.created || []) {
        if (!safeRel(rel) || keep.has(rel)) continue;
        const abs = path.join(root, rel);
        // on case-insensitive file systems, do not delete the file that was just restored
        const twin = target.files.find((f) => f.toLowerCase() === rel.toLowerCase());
        if (twin) continue;
        if (fs.existsSync(abs)) { fs.unlinkSync(abs); removed.push(rel); }
      }
    }
    const putExtras = (m) => {
      for (const e of m.extra) {
        if (e.existed && e.stored) { fs.mkdirSync(path.dirname(e.abs), { recursive: true }); fs.copyFileSync(path.join(this.dir, m.id, e.stored), e.abs); }
        else if (!e.existed && fs.existsSync(e.abs)) fs.unlinkSync(e.abs);
      }
    };
    const assetSet = new Set();
    const note = (m) => { for (const e of m.extra) if (/\.(uasset|umap)$/i.test(e.abs)) assetSet.add(e.abs); };
    for (const m of laterAssets) { putExtras(m); note(m); } // newest first, the oldest state wins
    putExtras(target);
    if (target.kind === 'assets') note(target);
    return { restored, removed, assets: assetSet.size, safetyId: safety ? safety.id : null, label: target.label };
  }

  remove(id) {
    if (!/^[0-9-]+$/.test(id)) throw new Error(T('Invalid backup id.'));
    fs.rmSync(path.join(this.dir, id), { recursive: true, force: true });
  }
}

module.exports = { Backups };
