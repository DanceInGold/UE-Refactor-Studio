'use strict';
// Werte und Texte: alles, was in U-Makros hinter einem "=" steht (Category = "Health",
// DisplayName = "…", ClampMin = 0 …) sowie gewöhnliche String-Literale im Code.
// Ein Klick auf einen solchen Wert findet alle gleichen Werte im Projekt, damit sie sich
// gemeinsam ändern lassen. Die Schlüssel selbst (Category, meta, …) gibt Unreal vor.
const { T, F_INCLUDE } = require('./lexer');

// Bei diesen Schlüsseln ist ein Bezeichner ohne Anführungszeichen ein Verweis auf ein Symbol, kein Wert
const REF_KEYS = new Set(['replicatedusing', 'blueprintgetter', 'blueprintsetter', 'editcondition']);
const KEY_INFO = {
  category: 'Category ordnet Eigenschaften und Funktionen im Details-Panel und in der Blueprint-Palette ein. Das ist reine Anzeige: Blueprints und gespeicherte Werte bleiben gültig, ein Core Redirect ist nicht nötig.',
  displayname: 'DisplayName ändert nur den angezeigten Namen im Editor. Verweise in Blueprints laufen weiter über den C++-Namen.',
  tooltip: 'ToolTip ist reiner Hilfetext im Editor.',
  keywords: 'Keywords beeinflussen nur die Suche in der Blueprint-Palette.',
  clampmin: 'ClampMin/ClampMax begrenzen die Eingabe im Details-Panel. Bereits gespeicherte Werte außerhalb der Grenze bleiben bis zur nächsten Bearbeitung erhalten.',
  clampmax: 'ClampMin/ClampMax begrenzen die Eingabe im Details-Panel. Bereits gespeicherte Werte außerhalb der Grenze bleiben bis zur nächsten Bearbeitung erhalten.',
  uimin: 'UIMin/UIMax legen nur den Bereich des Schiebereglers fest.',
  uimax: 'UIMin/UIMax legen nur den Bereich des Schiebereglers fest.',
  classgroup: 'ClassGroup sortiert Komponenten im „Add Component“-Menü.',
  config: 'config legt fest, in welcher .ini-Datei die Klasse ihre Einstellungen speichert. Vorhandene Einträge in der alten Datei werden nicht verschoben.',
};

const enc = encodeURIComponent, dec = decodeURIComponent;

function strInner(tok, i) {
  const s = tok.starts[i], e = tok.ends[i], text = tok.text;
  const q = text.indexOf('"', s);
  if (q < 0 || q >= e - 1 || text.charCodeAt(e - 1) !== 34) return null;
  const prefix = text.slice(s, q);
  if (prefix.includes('R')) return null; // Raw-Strings bleiben außen vor
  return { s: q + 1, e: e - 1, text: text.slice(q + 1, e - 1) };
}

// Alle "Schlüssel = Wert"-Paare in den U-Makros einer Datei
function umacroPairs(file) {
  if (file._pairs) return file._pairs;
  const V = file.V, tok = file.tok, out = [];
  for (const um of file.umacros) {
    for (let k = um.open + 1; k < um.close; k++) {
      if (!V.isP(k, '=') || !V.isId(k - 1)) continue;
      const key = V.tx(k - 1), keyL = key.toLowerCase(), v = k + 1, i = V.A[v];
      if (v >= um.close) continue;
      if (V.ty(v) === T.STR) {
        const inner = strInner(tok, i);
        if (inner) out.push({ um, key, keyL, quoted: true, tokIdx: i, s: inner.s, e: inner.e, value: inner.text });
      } else if (V.isP(v, '(') && keyL !== 'meta' && (V.ty(v + 1) === T.ID || V.ty(v + 1) === T.NUM) && V.isP(v + 2, ')')) {
        const j = V.A[v + 1]; // einzelner Wert in Klammern, z. B. ClassGroup = (Demo)
        out.push({ um, key, keyL, quoted: false, tokIdx: j, s: tok.starts[j], e: tok.ends[j], value: V.tx(v + 1) });
      } else if ((V.ty(v) === T.ID || V.ty(v) === T.NUM) && (V.isP(v + 1, ',') || V.isP(v + 1, ')'))) {
        if (V.ty(v) === T.ID && REF_KEYS.has(keyL)) continue;
        out.push({ um, key, keyL, quoted: false, tokIdx: i, s: tok.starts[i], e: tok.ends[i], value: V.tx(v) });
      }
    }
  }
  file._pairs = out;
  file._pairTok = new Map(out.map((p) => [p.tokIdx, p]));
  return out;
}

// Zu welcher Deklaration gehört ein U-Makro? (für die Anzeige: "UHealthComponent::MaxHealth")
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
  if (ty !== T.STR || (tok.flags[i] & F_INCLUDE)) return null;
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
        if (p.value === V0) push(file, p.s, p.e, 'certain', 'Gleicher Wert für ' + p.key, p.key, true, title, p.quoted);
        else if (sym.keyL === 'category' && p.quoted && p.value.startsWith(V0 + '|')) push(file, p.s, p.s + V0.length, 'likely', 'Unterkategorie „' + p.value + '“ – der vordere Teil wird ersetzt', p.key, true, title, true);
        else if (p.value.toLowerCase() === lower) push(file, p.s, p.e, 'possible', 'Gleicher Wert in anderer Groß-/Kleinschreibung', p.key, false, title, p.quoted);
      } else if (p.value === V0) {
        push(file, p.s, p.e, 'possible', sym.key ? 'Gleicher Text unter einem anderen Schlüssel (' + p.key + ')' : 'Gleicher Text als ' + p.key + ' in einem U-Makro', p.key, false, title, p.quoted);
      }
    }
    // gewöhnliche String-Literale
    const tok = file.tok;
    for (let idx = file.text.indexOf('"' + V0 + '"'); idx >= 0; idx = file.text.indexOf('"' + V0 + '"', idx + 1)) {
      const i = require('./lexer').tokenAt(tok, idx + 1);
      if (i < 0 || tok.types[i] !== T.STR || (tok.flags[i] & F_INCLUDE) || file._pairTok.has(i)) continue;
      const inner = strInner(tok, i);
      if (!inner || inner.s !== idx + 1 || inner.text !== V0) continue;
      const ctx = stringContext(file, i);
      if (!sym.key && ctx === sym.ctx) push(file, inner.s, inner.e, 'certain', ctx ? 'Gleicher Text in ' + ctx + '(…)' : 'Gleicher Text', ctx || 'Text', true, null, true);
      else push(file, inner.s, inner.e, 'possible', ctx ? 'Gleicher Text in ' + ctx + '(…)' : 'Gleicher Text im Code', ctx || 'Text', false, null, true);
    }
  }
  occs.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : a.start - b.start));
  return occs;
}

function validateValue(sym, value, occs) {
  const msgs = [];
  const done = () => ({ ok: !msgs.some((m) => m.level === 'error'), messages: msgs });
  if (!value) { msgs.push({ level: 'error', text: 'Neuen Wert eingeben.', quiet: true }); return done(); }
  if (value === sym.value) { msgs.push({ level: 'error', text: 'Der neue Wert ist gleich dem alten.', quiet: true }); return done(); }
  if (/[\r\n]/.test(value)) { msgs.push({ level: 'error', text: 'Ein Wert darf keinen Zeilenumbruch enthalten.' }); return done(); }
  if (/(^|[^\\])(\\\\)*"/.test(value)) { msgs.push({ level: 'error', text: 'Ein Anführungszeichen im Text muss als \\" geschrieben werden.' }); return done(); }
  if (/(^|[^\\])(\\\\)*\\$/.test(value)) { msgs.push({ level: 'error', text: 'Der Wert darf nicht mit einem einzelnen \\ enden.' }); return done(); }
  const k = sym.keyL;
  if (k === 'category') {
    if (/^\||\|$|\|\s*\|/.test(value)) msgs.push({ level: 'warn', text: 'Der senkrechte Strich trennt Unterkategorien. Am Anfang, am Ende oder doppelt erzeugt er leere Ebenen.' });
    if (value !== value.trim() || /\s\||\|\s/.test(value)) msgs.push({ level: 'warn', text: 'Leerzeichen am Rand oder um den senkrechten Strich werden Teil des Kategorienamens.' });
    if (value.includes('|')) msgs.push({ level: 'info', text: 'Mit „|“ entsteht eine Unterkategorie: ' + value.split('|').map((x) => x.trim()).join(' › ') });
  }
  if (/^(clampmin|clampmax|uimin|uimax|delta|sliderexponent|units)$/.test(k) && k !== 'units' && !/^-?\d+(\.\d+)?$/.test(value)) msgs.push({ level: 'warn', text: sym.key + ' erwartet eine Zahl.' });
  if (!sym.key && /%[sdfiu]|%\.\d*f/.test(sym.value)) {
    const count = (s) => (s.match(/%(?!%)/g) || []).length;
    if (count(value) !== count(sym.value)) msgs.push({ level: 'warn', text: 'Der alte Text hat ' + count(sym.value) + ' Platzhalter (%s, %d, %f …), der neue ' + count(value) + '. Bei Log- und Format-Aufrufen müssen sie zu den Argumenten passen.' });
  }
  if (occs && !BARE_OK.test(value) && occs.some((o) => o.checked && o.variant && o.variant.bare)) {
    msgs.push({ level: 'info', text: 'Stellen ohne Anführungszeichen (zum Beispiel ' + (sym.key || 'Category') + '=' + sym.value + ') bekommen welche, weil der neue Wert Sonderzeichen enthält.' });
  }
  return done();
}

function valueFacts(sym) {
  const facts = [];
  if (sym.key) {
    facts.push({ tone: 'info', text: KEY_INFO[sym.keyL] || (sym.key + ' ist eine Angabe für den Editor. Der Wert steht nur im C++-Code; Blueprints speichern ihn nicht.') });
  } else {
    facts.push({ tone: 'info', text: 'Gewöhnlicher Text im Code. Ob ein Asset denselben Text erwartet – etwa als Socket-, Tag-, Zeilen- oder Eingabename – lässt sich aus dem C++-Code nicht ablesen.' });
    if (sym.ctx) facts.push({ tone: 'warn', text: 'Der Text wird an ' + sym.ctx + '(…) übergeben. Wenn dort ein Name aus dem Editor gemeint ist, muss er dort genauso geändert werden.' });
  }
  return facts;
}

module.exports = { valueSymbolAt, symbolFromId, analyzeValue, validateValue, valueFacts, umacroPairs, makeSymbol };
