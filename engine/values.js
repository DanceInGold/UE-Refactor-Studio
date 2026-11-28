'use strict';
// Values and texts: everything after an "=" inside U-macros (Category = "Health",
// DisplayName = "…", ClampMin = 0 …) as well as ordinary string literals in code.
// Clicking such a value finds all equal values in the project so they can be
// changed together. The keys themselves (Category, meta, …) are defined by Unreal.
const { T } = require('./i18n');
const { T: TK, F_INCLUDE } = require('./lexer');

// For these keys an unquoted identifier is a reference to a symbol, not a value
const REF_KEYS = new Set(['replicatedusing', 'blueprintgetter', 'blueprintsetter', 'editcondition']);
const KEY_INFO = {
  category: 'Category sorts properties and functions in the Details panel and the Blueprint palette. It is display only: Blueprints and stored values stay valid, no core redirect is needed.',
  displayname: 'DisplayName only changes the name shown in the editor. References in Blueprints keep using the C++ name.',
  tooltip: 'ToolTip is plain help text in the editor.',
  keywords: 'Keywords only affect the search in the Blueprint palette.',
  clampmin: 'ClampMin/ClampMax limit the input in the Details panel. Values already stored outside the limit stay until they are edited next.',
  clampmax: 'ClampMin/ClampMax limit the input in the Details panel. Values already stored outside the limit stay until they are edited next.',
  uimin: 'UIMin/UIMax only set the range of the slider.',
  uimax: 'UIMin/UIMax only set the range of the slider.',
  classgroup: 'ClassGroup sorts components in the “Add Component” menu.',
  config: 'config decides which .ini file the class stores its settings in. Existing entries in the old file are not moved.',
};

const enc = encodeURIComponent, dec = decodeURIComponent;

function strInner(tok, i) {
  const s = tok.starts[i], e = tok.ends[i], text = tok.text;
  const q = text.indexOf('"', s);
  if (q < 0 || q >= e - 1 || text.charCodeAt(e - 1) !== 34) return null;
  const prefix = text.slice(s, q);
  if (prefix.includes('R')) return null; // raw strings are left alone
  return { s: q + 1, e: e - 1, text: text.slice(q + 1, e - 1) };
}

// All "key = value" pairs in the U-macros of a file
function umacroPairs(file) {
  if (file._pairs) return file._pairs;
  const V = file.V, tok = file.tok, out = [];
  for (const um of file.umacros) {
    for (let k = um.open + 1; k < um.close; k++) {
      if (!V.isP(k, '=') || !V.isId(k - 1)) continue;
      const key = V.tx(k - 1), keyL = key.toLowerCase(), v = k + 1, i = V.A[v];
      if (v >= um.close) continue;
      if (V.ty(v) === TK.STR) {
        const inner = strInner(tok, i);
        if (inner) out.push({ um, key, keyL, quoted: true, tokIdx: i, s: inner.s, e: inner.e, value: inner.text });
      } else if (V.isP(v, '(') && keyL !== 'meta' && (V.ty(v + 1) === TK.ID || V.ty(v + 1) === TK.NUM) && V.isP(v + 2, ')')) {
        const j = V.A[v + 1]; // single value in parentheses, e.g. ClassGroup = (Demo)
        out.push({ um, key, keyL, quoted: false, tokIdx: j, s: tok.starts[j], e: tok.ends[j], value: V.tx(v + 1) });
      } else if ((V.ty(v) === TK.ID || V.ty(v) === TK.NUM) && (V.isP(v + 1, ',') || V.isP(v + 1, ')'))) {
        if (V.ty(v) === TK.ID && REF_KEYS.has(keyL)) continue;
        out.push({ um, key, keyL, quoted: false, tokIdx: i, s: tok.starts[i], e: tok.ends[i], value: V.tx(v) });
      }
    }
  }
  file._pairs = out;
  file._pairTok = new Map(out.map((p) => [p.tokIdx, p]));
  return out;
}

// Which declaration does a U-macro belong to? (for display: "UHealthComponent::MaxHealth")
function ownerLabel(file, um) {
  if (!file._macroOwner) {
    const m = new Map(), mo = file.model;
    for (const c of mo.classes) if (c.macro) m.set(c.macro.open, c.name);
    for (const e of mo.enums) {
      if (e.macro) m.set(e.macro.open, e.nsAlias || e.name);
      for (const v of e.values) if (v.metaOpen !== undefined) m.set(v.metaOpen, (e.nsAlias || e.name) + '::' + v.name);
    }
    for (const f of mo.functions) if (f.macro) m.set(f.macro.open, (f.owner ? f.owner + '::' : '') + f.name + '()');
    for (const v of mo.variables) if (v.macro && !m.has(v.macro.open)) m.set(v.macro.open, (v.owner ? v.owner + '::' : '') + v.name);
    file._macroOwner = m;
  }
  return file._macroOwner.get(um.open) || null;
}

function makeSymbol(key, value, ctx) {
  const keyL = key ? key.toLowerCase() : '';
  return {
    id: 'v:' + enc(key || '') + ':' + enc(ctx || '') + ':' + enc(value), kind: 'value', name: value, value, key: key || null, keyL, ctx: ctx || null,
    owner: null, decls: [], rootDecl: null, macro: null, declared: true, variants: [{ text: value, make: (n) => n }],
  };
}
function symbolFromId(id) {
  const parts = id.slice(2).split(':');
  if (parts.length !== 3) return null;
  return makeSymbol(dec(parts[0]) || null, dec(parts[2]), dec(parts[1]) || null);
}

function valueSymbolAt(P, file, i) {
  const tok = file.tok, ty = tok.types[i];
  umacroPairs(file);
  const pair = file._pairTok.get(i);
  if (pair) return pair.value === '' ? null : makeSymbol(pair.key, pair.value, null);
  if (ty !== TK.STR || (tok.flags[i] & F_INCLUDE)) return null;
  const inner = strInner(tok, i);
  if (!inner || inner.text === '') return null;
  const { stringContext } = require('./analyze');
  return makeSymbol(null, inner.text, stringContext(file, i));
}

const BARE_OK = /^[A-Za-z0-9_.]+$/;

function analyzeValue(P, sym) {
  const { lineInfo, stringContext } = require('./analyze');
  const occs = [], V0 = sym.value, lower = V0.toLowerCase();
  const push = (file, s, e, level, reason, role, checked, title, quoted) => {
    const li = lineInfo(file, s);
    occs.push({
      id: file.id + ':' + s, fileId: file.id, rel: file.rel, start: s, end: e, line: li.line, col: li.col, lineText: li.lineText,
      category: 'code', level, reason, role, checked, title: title || null,
      variant: { text: file.tok.text.slice(s, e), bare: !quoted, make: quoted ? (n) => n : (n) => (BARE_OK.test(n) ? n : '"' + n + '"') },
    });
  };
  for (const file of P.files) {
    if (file.text.indexOf(V0) < 0 && file.text.toLowerCase().indexOf(lower) < 0) continue;
    const pairs = umacroPairs(file);
    for (const p of pairs) {
      const title = ownerLabel(file, p.um);
      if (sym.key && p.keyL === sym.keyL) {
        if (p.value === V0) push(file, p.s, p.e, 'certain', (T('Same value for') + ' ') + p.key, p.key, true, title, p.quoted);
        else if (sym.keyL === 'category' && p.quoted && p.value.startsWith(V0 + '|')) push(file, p.s, p.s + V0.length, 'likely', T('Subcategory “') + p.value + T('” – the leading part is replaced'), p.key, true, title, true);
        else if (p.value.toLowerCase() === lower) push(file, p.s, p.e, 'possible', T('Same value with different letter case'), p.key, false, title, p.quoted);
      } else if (p.value === V0) {
        push(file, p.s, p.e, 'possible', sym.key ? T('Same text under a different key (') + p.key + ')' : (T('Same text as') + ' ') + p.key + (' ' + T('in a U-macro')), p.key, false, title, p.quoted);
      }
    }
    // ordinary string literals
    const tok = file.tok;
    for (let idx = file.text.indexOf('"' + V0 + '"'); idx >= 0; idx = file.text.indexOf('"' + V0 + '"', idx + 1)) {
      const i = require('./lexer').tokenAt(tok, idx + 1);
      if (i < 0 || tok.types[i] !== TK.STR || (tok.flags[i] & F_INCLUDE) || file._pairTok.has(i)) continue;
      const inner = strInner(tok, i);
      if (!inner || inner.s !== idx + 1 || inner.text !== V0) continue;
      const ctx = stringContext(file, i);
      if (!sym.key && ctx === sym.ctx) push(file, inner.s, inner.e, 'certain', ctx ? (T('Same text in') + ' ') + ctx + '(…)' : T('Same text'), ctx || T('Text'), true, null, true);
      else push(file, inner.s, inner.e, 'possible', ctx ? (T('Same text in') + ' ') + ctx + '(…)' : T('Same text in code'), ctx || T('Text'), false, null, true);
    }
  }
  occs.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : a.start - b.start));
  return occs;
}

function validateValue(sym, value, occs) {
  const msgs = [];
  const done = () => ({ ok: !msgs.some((m) => m.level === 'error'), messages: msgs });
  if (!value) { msgs.push({ level: 'error', text: T('Enter a new value.'), quiet: true }); return done(); }
  if (value === sym.value) { msgs.push({ level: 'error', text: T('The new value is the same as the old one.'), quiet: true }); return done(); }
  if (/[\r\n]/.test(value)) { msgs.push({ level: 'error', text: T('A value must not contain a line break.') }); return done(); }
  if (/(^|[^\\])(\\\\)*"/.test(value)) { msgs.push({ level: 'error', text: T('A quotation mark inside the text has to be written as \\".') }); return done(); }
  if (/(^|[^\\])(\\\\)*\\$/.test(value)) { msgs.push({ level: 'error', text: T('The value must not end with a single \\.') }); return done(); }
  const k = sym.keyL;
  if (k === 'category') {
    if (/^\||\|$|\|\s*\|/.test(value)) msgs.push({ level: 'warn', text: T('The vertical bar separates subcategories. At the start, at the end or doubled it creates empty levels.') });
    if (value !== value.trim() || /\s\||\|\s/.test(value)) msgs.push({ level: 'warn', text: T('Spaces at the edges or around the vertical bar become part of the category name.') });
    if (value.includes('|')) msgs.push({ level: 'info', text: (T('A “|” creates a subcategory:') + ' ') + value.split('|').map((x) => x.trim()).join(' › ') });
  }
  if (/^(clampmin|clampmax|uimin|uimax|delta|sliderexponent|units)$/.test(k) && k !== 'units' && !/^-?\d+(\.\d+)?$/.test(value)) msgs.push({ level: 'warn', text: sym.key + (' ' + T('expects a number.')) });
  if (!sym.key && /%[sdfiu]|%\.\d*f/.test(sym.value)) {
    const count = (s) => (s.match(/%(?!%)/g) || []).length;
    if (count(value) !== count(sym.value)) msgs.push({ level: 'warn', text: (T('The old text has') + ' ') + count(sym.value) + (' ' + T('placeholders (%s, %d, %f …), the new one') + ' ') + count(value) + T('. In log and format calls they have to match the arguments.') });
  }
  if (occs && !BARE_OK.test(value) && occs.some((o) => o.checked && o.variant && o.variant.bare)) {
    msgs.push({ level: 'info', text: (T('Places without quotes (for example') + ' ') + (sym.key || 'Category') + '=' + sym.value + T(') get quotes because the new value contains special characters.') });
  }
  return done();
}

function valueFacts(sym) {
  const facts = [];
  if (sym.key) {
    facts.push({ tone: 'info', text: KEY_INFO[sym.keyL] ? T(KEY_INFO[sym.keyL]) : (sym.key + (' ' + T('is a setting for the editor. The value only exists in the C++ code; Blueprints do not store it.'))) });
  } else {
    facts.push({ tone: 'info', text: T('Ordinary text in code. Whether an asset expects the same text – for example as a socket, tag, row or input name – cannot be told from the C++ code.') });
    if (sym.ctx) facts.push({ tone: 'warn', text: (T('The text is passed to') + ' ') + sym.ctx + T('(…). If a name from the editor is meant there, it has to be changed there in the same way.') });
  }
  return facts;
}

module.exports = { valueSymbolAt, symbolFromId, analyzeValue, validateValue, valueFacts, umacroPairs, makeSymbol };
