'use strict';
// Reads the name tables of .uasset/.umap files. Unreal stores every name an asset uses in there
// (functions, properties, classes, paths) – independent of the engine version – as a sequence of
// [int32 length][characters][0][4 byte hash]. The table is located through
// this pattern, without interpreting the version-dependent file header.
const { T } = require('./i18n');
const fs = require('fs');
const path = require('path');

const CHUNK = 64 * 1024;
const MAX_TABLE = 24 * 1024 * 1024;

function entryAt(buf, off, hashSize) {
  if (off + 4 > buf.length) return null;
  const len = buf.readInt32LE(off);
  if (len >= 2 && len <= 1024) {
    const end = off + 4 + len;
    if (end + hashSize > buf.length) return { need: true };
    if (buf[end - 1] !== 0) return null;
    for (let i = off + 4; i < end - 1; i++) { const c = buf[i]; if (c < 0x20 || c > 0x7E) return null; }
    return { name: buf.toString('latin1', off + 4, end - 1), next: end + hashSize };
  }
  if (len <= -2 && len >= -1024) {
    const bytes = -len * 2, end = off + 4 + bytes;
    if (end + hashSize > buf.length) return { need: true };
    if (buf[end - 1] !== 0 || buf[end - 2] !== 0) return null;
    return { name: buf.toString('utf16le', off + 4, end - 2), next: end + hashSize };
  }
  return null;
}

function runLength(buf, off, hashSize, limit) {
  let n = 0, cur = off;
  while (n < limit) { const e = entryAt(buf, cur, hashSize); if (!e || e.need) break; n++; cur = e.next; }
  return n;
}

function readNameTable(file) {
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch (e) { return null; }
  try {
    const size = fs.fstatSync(fd).size;
    let buf = Buffer.alloc(Math.min(size, CHUNK));
    fs.readSync(fd, buf, 0, buf.length, 0);
    if (buf.length < 16) return { names: [], raw: null };
    const grow = () => {
      if (buf.length >= size || buf.length >= MAX_TABLE) return false;
      const nb = Buffer.alloc(Math.min(size, buf.length * 4));
      buf.copy(nb); fs.readSync(fd, nb, buf.length, nb.length - buf.length, buf.length); buf = nb;
      return true;
    };
    let start = -1, hashSize = 4;
    const scanEnd = Math.min(buf.length - 8, CHUNK);
    for (const hs of [4, 0]) {
      for (let off = 4; off < scanEnd; off++) {
        const len = buf.readInt32LE(off);
        if (!((len >= 2 && len <= 1024) || (len <= -2 && len >= -1024))) continue;
        if (runLength(buf, off, hs, 4) >= 4) { start = off; hashSize = hs; break; }
      }
      if (start >= 0) break;
    }
    if (start < 0) {
      // no table recognised (e.g. cooked asset): raw text as a fallback
      const rawLen = Math.min(size, 512 * 1024);
      if (buf.length < rawLen) { const nb = Buffer.alloc(rawLen); fs.readSync(fd, nb, 0, rawLen, 0); buf = nb; }
      return { names: null, raw: buf.toString('latin1').toLowerCase() };
    }
    const names = []; let cur = start;
    for (;;) {
      const e = entryAt(buf, cur, hashSize);
      if (!e) break;
      if (e.need) { if (!grow()) break; continue; }
      names.push(e.name); cur = e.next;
      if (names.length > 400000) break;
    }
    return { names, raw: null };
  } catch (e) { return null; } finally { try { fs.closeSync(fd); } catch (e2) { /* ignore */ } }
}

function assetKind(file, set) {
  if (/\.umap$/i.test(file)) return 'Level';
  if (set.has('widgetblueprintgeneratedclass')) return 'Widget Blueprint';
  if (set.has('animblueprintgeneratedclass')) return 'Anim Blueprint';
  if (set.has('blueprintgeneratedclass')) return 'Blueprint';
  if (set.has('datatable')) return 'DataTable';
  if (set.has('userdefinedstruct')) return 'Struct asset';
  if (set.has('userdefinedenum')) return 'Enum asset';
  return 'Asset';
}

function walkAssets(dir, out) {
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let entries; try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { continue; }
    for (const ent of entries) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) stack.push(full);
      else if (/\.(uasset|umap)$/i.test(ent.name)) out.push(full);
    }
  }
  return out;
}

class AssetIndex {
  constructor() { this.cache = new Map(); this.dirs = []; this.total = 0; this.builtAt = 0; }

  async build(dirs, baseDir, onProgress) {
    this.dirs = dirs; this.baseDir = baseDir;
    const files = [];
    for (const d of dirs) walkAssets(d, files);
    const seen = new Set(files);
    for (const key of Array.from(this.cache.keys())) if (!seen.has(key)) this.cache.delete(key);
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      let st; try { st = fs.statSync(f); } catch (e) { continue; }
      const prev = this.cache.get(f);
      if (!prev || prev.mtimeMs !== st.mtimeMs || prev.size !== st.size) {
        const t = readNameTable(f);
        if (t) {
          const lower = t.names ? t.names.map((n) => n.toLowerCase()) : null;
          const set = new Set(lower || []);
          this.cache.set(f, { mtimeMs: st.mtimeMs, size: st.size, set: lower ? set : null, raw: t.raw, kind: assetKind(f, set) });
        }
      }
      if (i % 40 === 0) {
        if (onProgress) onProgress({ phase: 'assets', done: i + 1, total: files.length });
        await new Promise((r) => setImmediate(r));
      }
    }
    this.total = files.length; this.builtAt = Date.now();
    return this;
  }

  query(q) {
    const hits = [];
    const names = q.names.map((n) => n.toLowerCase()), weak = (q.weak || []).map((n) => n.toLowerCase());
    const owners = q.owners.map((n) => n.toLowerCase()), script = q.script ? q.script.toLowerCase() : null;
    const typeQuery = !owners.length;
    const rawHas = (raw, w) => { const i = raw.indexOf(w); return i >= 0; };
    for (const [file, a] of this.cache) {
      let nameHit = null, weakHit = null, ownerHit = null, scriptHit = false;
      if (a.set) {
        nameHit = names.find((n) => a.set.has(n)) || null;
        if (!nameHit) weakHit = weak.find((n) => a.set.has(n)) || null;
        if (!nameHit && !weakHit) continue;
        ownerHit = owners.find((n) => a.set.has(n)) || null;
        scriptHit = !!script && a.set.has(script);
      } else if (a.raw) {
        nameHit = names.find((n) => rawHas(a.raw, n)) || null;
        if (!nameHit) continue;
        ownerHit = owners.find((n) => rawHas(a.raw, n)) || null;
        scriptHit = !!script && rawHas(a.raw, script);
      } else continue;
      let level = 'low';
      const evidence = [];
      if (nameHit && q.exact) evidence.push(T('Script path') + ' ' + q.names[names.indexOf(nameHit)]);
      else if (nameHit) evidence.push(T('Name “') + (q.names[names.indexOf(nameHit)]) + T('”'));
      else evidence.push(T('Name “') + (q.weak[weak.indexOf(weakHit)]) + T('” (without enum context)'));
      if (ownerHit) evidence.push(T('Class “') + q.owners[owners.indexOf(ownerHit)] + T('”'));
      if (scriptHit) evidence.push((T('Module') + ' ') + q.script);
      if (a.raw) { level = q.exact || (ownerHit && scriptHit) ? 'medium' : 'low'; evidence.push(T('raw text search only')); }
      else if (!nameHit) level = scriptHit ? 'medium' : 'low';
      else if (q.exact) level = 'high'; // the name is a full script path, nothing else can be meant
      else if (typeQuery) level = scriptHit ? 'high' : (nameHit.length >= 8 ? 'medium' : 'low');
      else if (ownerHit && (scriptHit || !script)) level = 'high';
      else if (ownerHit || scriptHit) level = 'medium';
      hits.push({ file, rel: this.baseDir ? path.relative(this.baseDir, file).split(path.sep).join('/') : file, name: path.basename(file), kind: a.kind, level, evidence });
    }
    const order = { high: 0, medium: 1, low: 2 };
    hits.sort((x, y) => order[x.level] - order[y.level] || (x.rel < y.rel ? -1 : 1));
    return { available: true, total: this.total, hits };
  }
}

module.exports = { AssetIndex, readNameTable };
