'use strict';
// Liest und schreibt Quelltext so, dass Kodierung, BOM und Zeilenenden unverändert bleiben.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function hashBuffer(buf) { return crypto.createHash('sha1').update(buf).digest('hex'); }

function decode(buf) {
  if (buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) return { text: buf.toString('utf8', 3), enc: 'utf8bom' };
  if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) return { text: buf.toString('utf16le', 2), enc: 'utf16le' };
  if (buf.length >= 2 && buf[0] === 0xFE && buf[1] === 0xFF) {
    const sw = Buffer.from(buf.subarray(2)); sw.swap16();
    return { text: sw.toString('utf16le'), enc: 'utf16be' };
  }
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf), enc: 'utf8' }; }
  catch (e) { return { text: buf.toString('latin1'), enc: 'latin1' }; }
}

function encode(text, enc) {
  switch (enc) {
    case 'utf8bom': return Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from(text, 'utf8')]);
    case 'utf16le': return Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(text, 'utf16le')]);
    case 'utf16be': { const b = Buffer.from(text, 'utf16le'); b.swap16(); return Buffer.concat([Buffer.from([0xFE, 0xFF]), b]); }
    case 'latin1': return Buffer.from(text, 'latin1');
    default: return Buffer.from(text, 'utf8');
  }
}

function readText(file) {
  const buf = fs.readFileSync(file);
  const d = decode(buf);
  return { text: d.text, enc: d.enc, hash: hashBuffer(buf), size: buf.length };
}

function writeAtomic(file, buf) {
  const tmp = path.join(path.dirname(file), '.' + path.basename(file) + '.uers-tmp');
  fs.writeFileSync(tmp, buf);
  try { fs.renameSync(tmp, file); }
  catch (e) { try { fs.unlinkSync(tmp); } catch (e2) { /* egal */ } throw e; }
}

function writeText(file, text, enc) { writeAtomic(file, encode(text, enc)); }

module.exports = { readText, writeText, writeAtomic, decode, encode, hashBuffer };
